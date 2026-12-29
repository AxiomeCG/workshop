/** The three tests of the nightstand. `public/demos/nightstand/assembly.json` holds the same, and a test keeps them equal. */

import type { TryIt } from '../model/assemblySchema';

export const NIGHTSTAND_TRY_IT: TryIt = {
  environment: 'grid',
  scenarios: [
    {
      id: 'daily-use',
      name: 'Daily use',
      description: 'A hand pulls the drawer out by 240 mm, 15 kg go on the top, and the drawer goes back in.',
      actor: { assetId: 'workshop-hand', clip: 'Grasp', anchorM: [0.001, 0.493, 0.27], rotationYDeg: 180, followJointId: 'drawer-slide' },
      actions: [
        { atS: 0, kind: 'actor-clip', clip: 'Open' },
        { atS: 0.7, kind: 'actor-clip', clip: 'Grasp' },
        { atS: 1.2, kind: 'open-joint', jointId: 'drawer-slide' },
        { atS: 2.4, kind: 'set-load', loadKg: 15, zoneId: 'top-load' },
        { atS: 4.2, kind: 'close-joint', jointId: 'drawer-slide' },
        { atS: 5.4, kind: 'actor-clip', clip: 'Open' },
      ],
      assertions: [
        { metric: 'remainsStanding', op: '==', value: true, label: 'Stays standing' },
        { metric: 'maxTiltDeg', op: '<=', value: 5, label: 'Tilt with the drawer out' },
        { metric: 'safetyFactor', op: '>=', value: 5, label: 'Strength of the top' },
      ],
    },
    {
      id: 'side-bump',
      name: 'Side bump',
      description: 'A dummy kneels on the left and shoves the side, with 30 kg on the top.',
      actor: { assetId: 'workshop-dummy', clip: 'Push', anchorM: [-0.705, 0, 0], rotationYDeg: 90 },
      actions: [
        { atS: 0, kind: 'actor-clip', clip: 'Idle' },
        { atS: 0.2, kind: 'set-load', loadKg: 30, zoneId: 'top-load' },
        { atS: 1, kind: 'actor-clip', clip: 'Push' },
        { atS: 2.1, kind: 'push', direction: 'side', multiplier: 4 },
      ],
      assertions: [
        { metric: 'remainsStanding', op: '==', value: true, label: 'Stays standing' },
        { metric: 'maxTiltDeg', op: '<=', value: 12, label: 'Tilt after the shove' },
      ],
    },
    {
      id: 'human-scale',
      name: 'Human scale',
      description: 'A dummy 1.75 m tall stands next to the nightstand, which is 520 mm high, and reaches out.',
      actor: { assetId: 'workshop-dummy', clip: 'Idle', anchorM: [-0.62, 0, -0.02], rotationYDeg: 25 },
      actions: [
        { atS: 1.5, kind: 'actor-clip', clip: 'Reach' },
        { atS: 4, kind: 'actor-clip', clip: 'Idle' },
      ],
      assertions: [
        { metric: 'remainsStanding', op: '==', value: true, label: 'Stands by itself' },
        { metric: 'maxTiltDeg', op: '<=', value: 1, label: 'Stands level' },
      ],
    },
  ],
};
