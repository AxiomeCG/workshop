// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseManifest } from '../assemblySchema';
import { checkGrip, checkHand, handEndS } from '../handScript';
import { parseElement } from '../sceneFile';

const LEVER = { id: 'lever', type: 'revolute' as const, minM: 0, maxM: Math.PI / 4 };
const DRAWER = { id: 'drawer', type: 'slider' as const, minM: 0, maxM: 0.24 };
const GRIP = { atS: 0.3, grip: 'flat-palm@1', atM: [0, 0.1, 0], approach: [1, 0, 0], thumb: [0, 1, 0] };

const problemsOf = (hand: unknown): string[] => {
  const told: string[] = [];
  checkHand(hand, 'hand', [LEVER, DRAWER], (path, problem) => void told.push(`${path} ${problem}`));
  return told;
};
const acts = (...more: object[]) => problemsOf({ acts: [GRIP, ...more] });

describe('what an agent writes for a hand', () => {
  it('takes the three levels: a grip, the palm and the fingers, each joint', () => {
    expect(problemsOf({
      side: 'left', scale: 0.65,
      acts: [
        GRIP, { atS: 1.5, moveM: [0.05, 0, 0], forS: 0.5, mostN: 3 }, { atS: 2, palm: { atM: [0, 0.2, 0], faces: [0, -1, 0], thumb: [1, 0, 0] } }, { atS: 3, turnDeg: 30, axis: [0, 0, 1] },
        { atS: 4, follow: 'lever', toDeg: 35, forS: 1 }, { atS: 5, follow: 'drawer', toM: 0.1 }, { atS: 6, curl: { index: 0.8 } }, { atS: 7, bones: { thumb: [70, 20, 30, 40] } }, { atS: 8, release: true },
      ],
    })).toEqual([]);
  });

  it('says what is wrong, where, and what it may be', () => {
    expect(acts({ atS: 0.1, release: true })).toEqual(['hand.acts[1].atS must be from 0.3 to 60 seconds: the acts are in order']);
    expect(acts({ atS: 2, wave: true })[0]).toMatch(/^hand\.acts\[1\] must have one of grip, moveM, palm/);
    expect(acts({ atS: 2, moveM: [0, 0, 0], release: true })[0]).toMatch(/must have one of/);
    expect(acts({ atS: 2, follow: 'door', toDeg: 3 })).toEqual(['hand.acts[1].follow must be the id of a joint']);
    expect(acts({ atS: 2, follow: 'lever', toDeg: 90 })).toEqual(['hand.acts[1].toDeg must be from 0 to 45']);
    expect(acts({ atS: 2, follow: 'drawer', toDeg: 10 })).toContain('hand.acts[1].toDeg must be left out: that joint goes with `toM`');
    expect(acts({ atS: 2, bones: { index: [10, 200, 0] } })).toEqual(['hand.acts[1].bones.index[1] must be from 0 to 110 degrees']);
    expect(acts({ atS: 2, bones: { thumb: [10, 20, 0] } })[0]).toMatch(/must be 4 angles/);
    expect(acts({ atS: 2, curl: { index: 2 } })[0]).toMatch(/from 0, straight, to 1, a fist/);
    expect(acts({ atS: 2, moveM: [0, 0, 0], mostN: 900 })[0]).toMatch(/newtons/);
    expect(acts({ atS: 2, moveM: [0, 0, 0], speed: 3 })[0]).toMatch(/speed must be left out/);
    expect(problemsOf({ acts: [{ atS: 0, moveM: [0, 0, 0] }] })[0]).toMatch(/must come after a `grip` or a `palm`/);
    expect(problemsOf({ acts: [{ ...GRIP, thumb: [1, 0.1, 0] }] })[0]).toMatch(/must be across `approach`/);
    expect(problemsOf({ acts: [{ ...GRIP, grip: 'flat-palm' }] })[0]).toMatch(/with its version/);
    expect(problemsOf({ acts: [] })[0]).toMatch(/1 to 40 acts/);
    expect(problemsOf({ scale: 9, acts: [GRIP] })[0]).toMatch(/a hand of 185 mm/);
  });

  it('refuses acts that cannot follow each other', () => {
    const release = (atS: number) => ({ atS, release: true });
    expect(acts(release(2), release(3.5))).toEqual(['hand.acts[2] must come after a `grip` or a `palm`: the hand has let go, and is away']);
    expect(acts(release(2), { atS: 4, moveM: [0, 0.1, 0] })[0]).toMatch(/the hand has let go/);
    expect(acts(release(2), { ...GRIP, atS: 4 }, release(6))).toEqual([]);
    // The second would take the place of the first, and what that one was to do would not be looked at.
    expect(acts({ atS: 1, moveM: [0, -0.04, 0] })).toEqual(['hand.acts[1].atS must be 1.5 or more: until then the arm does its `grip` of acts[0]. Start later, or give that one a shorter `forS`']);
    expect(acts({ atS: 1.5, moveM: [0, 0, 0], forS: 2 }, release(3))[0]).toMatch(/must be 3\.5 or more/);
    // The fingers may move while the arm does.
    expect(acts({ atS: 1.5, moveM: [0, 0, 0] }, { atS: 1.8, curl: { index: 0.5 } }, release(2.5))).toEqual([]);
  });

  it('knows when the last act is over', () => {
    expect(handEndS({ acts: [{ atS: 1, release: true, forS: 2 }, { atS: 2, curl: {} }] })).toBe(3);
  });

  it('refuses in a manifest what would take the hand away from what it holds', () => {
    const manifest = JSON.parse(readFileSync('examples/door-handle/assembly.json', 'utf8'));
    const [scenario] = manifest.tryIt.scenarios;
    const wrong = (change: object) => () => parseManifest({ ...manifest, tryIt: { ...manifest.tryIt, scenarios: [{ ...scenario, ...change }] } });
    expect(wrong({})).not.toThrow();
    expect(wrong({ actor: { assetId: 'workshop-hand', clip: 'Push', anchorM: [0, 0, 0] } })).toThrow(/scenarios\[0\]\.actor.*left out/);
    expect(wrong({ actions: [{ atS: 1, kind: 'set-wall', wall: 'concrete' }] })).toThrow(/starts the physics again/);
    expect(wrong({ hand: { acts: [{ atS: 0, release: true }] } })).toThrow(/scenarios\[0\]\.hand\.acts\[0\]/);
    const spring = (springBackNm: number) => () => parseManifest({ ...manifest, joints: [{ ...manifest.joints[0], springBackNm }] });
    expect(spring(0.4)).not.toThrow();
    expect(spring(-1)).toThrow(/springBackNm/);
  });
});

describe('a grip', () => {
  const told = (grip: unknown) => {
    const problems: string[] = [];
    checkGrip(grip, 'grip', (path, problem) => void problems.push(`${path} ${problem}`));
    return problems;
  };

  it('of the library is one that the check takes', () => {
    const grips = readdirSync('library').flatMap((id) => {
      const element = parseElement(readFileSync(`library/${id}/1/element.json`, 'utf8'), { id, version: 1 });
      return element.grip ? [[id, told(element.grip)]] : [];
    });
    expect(grips).toEqual([['cup-handle', []], ['flat-palm', []], ['lever-handle', []]]);
  });

  it('is refused with the place of what is wrong', () => {
    expect(told({ atHandMm: [0, 0, 0], leads: 'elbow', ready: {}, close: [{ afterS: 0, deg: { index: [0, 0] } }], fromMm: 90, mostN: 4, armN: 4 })).toEqual([
      'grip.leads must be "palm" or "fingers"', 'grip.close[0].deg.index must be 3 angles in degrees, from the palm to the tip',
    ]);
  });
});
