// @vitest-environment node
/** What pushes at once has always been balanced so far. Should it ever not be, the report is to say so, and nothing that comes of it passes. */
import { expect, it, vi } from 'vitest';
import { buildScene } from '../../model/loadScene';
import { parseScene } from '../../model/sceneFile';
import { loadBox3D } from '../box3dWorld';
import { runScene } from '../scenePlay';

vi.mock('../motion', async (original) => ({ ...(await original<typeof import('../motion')>()), balanced: () => null }));

it('is unsure of a play in which what pushes could not be balanced', async () => {
  const scene = {
    schemaVersion: '1.0', id: 'test', name: 'Test', durationS: 1,
    items: [{ id: 'a', body: 'free', massKg: 0.1, atM: [0, 1, 0], shapes: [{ box: [0.02, 0.02, 0.02] }] }],
    joints: [{ id: 'a', pivot: 'a', axis: [0, 1, 0], limitsDeg: [-30, 0], motor: { mostNm: 0.1, speedDegS: 5 } }], expect: [{ joint: 'a', measure: 'endDeg', most: 1 }],
  };
  const report = runScene(await loadBox3D(), await buildScene(parseScene(JSON.stringify(scene)), async (path) => Promise.reject(new Error(path))));
  expect(report).toMatchObject({ ok: false, expected: [{ status: 'UNSURE' }], warnings: ['What pushes on the joints could not be balanced at each moment.'] });
});
