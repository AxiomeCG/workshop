/** A request to correct a print, to paste to whoever draws it: it has to be enough without the page. */

import type { Manifest, PrinterId } from '../model/assemblySchema';
import { PRINTERS } from '../model/printing';
import { amountOf, FROM_NAMES, LEVEL_NAMES, TITLES, type Notice } from './notices';

export function requestOf({ id, name, printSpec }: Pick<Manifest, 'id' | 'name' | 'printSpec'>, printer: PrinterId, notices: Notice[]): string {
  const { filament, layerHeightMm, supports } = printSpec!;
  return [
    `Correct “${name}” (\`${id}\`), a 3D print in ${filament}: layers of ${layerHeightMm} mm, ${supports ? 'with' : 'no'} supports, on a ${PRINTERS[printer].label}.`,
    ...notices.map((notice, i) => `${i + 1}. ${inWords(notice)}`),
    `Change nothing else. Then check it again: ${notices.length === 1 ? 'this' : 'these'} must be gone, and nothing new may come in.`,
  ].join('\n\n');
}

function inWords({ code, level, partIds, message, atMm, fix, evidence }: Notice): string {
  const ids = partIds.map((id) => `\`${id}\``);
  const parts = ids.length > 1 ? `parts ${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}` : `part ${ids[0]}`;
  const numbers = evidence.map((one) => `${one.name} ${amountOf(one)} (${FROM_NAMES[one.from]})`);
  return [
    `${TITLES[code]} (${LEVEL_NAMES[level].toLowerCase()}), ${parts}`,
    message,
    ...(atMm ? [`Where: x ${atMm[0]}, y ${atMm[1]}, z ${atMm[2]} mm in the assembled model, Y up.`] : []),
    `What to do: ${fix}`,
    ...(numbers.length > 0 ? [`Numbers: ${numbers.join('; ')}.`] : []),
  ].join('\n   ');
}
