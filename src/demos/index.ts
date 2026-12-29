/** The projects of the header: one from ClassCAD, a cabinet with a door, a stool, one from a 3D printer and one from a laser, all in the same format. */

import { loadAssembly, loadDefaultAssembly, proceduralAssembly, type Assembly } from '../model/loadAssembly';
import { crystalHolder } from './crystalHolder';
import { laserBox } from './laserBox';
import { workshopStool } from './workshopStool';

export type Demo = { id: string; name: string; load: () => Promise<Assembly> };

export const DEMOS: readonly Demo[] = [
  { id: 'nightstand', name: 'Scandinavian Nightstand', load: () => loadDefaultAssembly() },
  { id: 'cabinet', name: 'Wall Cabinet', load: () => loadAssembly('demos/cabinet/assembly.json') },
  { id: 'stool', name: workshopStool.manifest.name, load: async () => proceduralAssembly(workshopStool) },
  { id: 'crystal-holder', name: crystalHolder.manifest.name, load: async () => proceduralAssembly(crystalHolder) },
  { id: 'laser-box', name: laserBox.manifest.name, load: async () => proceduralAssembly(laserBox) },
];
