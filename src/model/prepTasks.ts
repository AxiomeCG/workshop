import type { Manifest } from './assemblySchema';
import { sidesMm } from './cutPlan';
import { formatLength, formatSize, type Store } from './storeCatalog';

export type PrepTask = { id: string; title: string; detail: string };

const HOLE_SAW_MM = 32;

/** What to do to the pieces between the saw and step 1, as far as the notes and the hardware of the model tell. */
export function prepTasks(manifest: Manifest, { system }: Store): PrepTask[] {
  const tasks: PrepTask[] = [];
  const length = (mm: number) => formatLength(mm, system);
  const noted = (pattern: RegExp) => {
    for (const part of manifest.parts) {
      const match = part.notes?.match(pattern);
      if (match) return { part, match };
    }
    return null;
  };

  const legs = noted(/taper(?:ed)? (\d+) to (\d+) mm/i);
  if (legs) {
    const lean = legs.part.notes!.match(/splayed (\d+) degrees/i);
    const [longest] = sidesMm(legs.part);
    tasks.push({
      id: 'legs',
      title: 'Shape the legs',
      detail:
        `Taper from ${length(Number(legs.match[1]))} at the top to ${length(Number(legs.match[2]))} at the foot` +
        (lean ? `, and cut both ends at ${lean[1]}° so that they lean. ` : '. ') +
        `They stand ${length(longest)} high.`,
    });
  }

  const pull = noted(/finger pull/i);
  if (pull) {
    const size = pull.part.notes!.match(/(\d+) [x×] (\d+) mm/);
    const shape = size ? `Half-moon, ${formatSize([Number(size[1]), Number(size[2])], system)}. ` : '';
    tasks.push({
      id: 'pull',
      title: `Cut the finger pull in the ${pull.part.name.toLowerCase()}`,
      detail: `${shape}Start with a Ø ${length(HOLE_SAW_MM)} hole saw, then follow the curve with a jigsaw.`,
    });
  }

  const eased = noted(/(?:chamfered|eased) ([\d.]+) mm/i);
  if (eased) {
    tasks.push({
      id: 'chamfer',
      title: `Chamfer the ${eased.part.name.toLowerCase()}`,
      detail: `${length(Number(eased.match[1]))} on the upper edges.`,
    });
  }

  const dowels = manifest.bom.find((line) => /dowel/i.test(line.name));
  const dowelSize = dowels?.spec.match(/(\d+) [x×] (\d+) mm/);
  if (dowels && dowelSize) {
    const [diameter, long] = [Number(dowelSize[1]), Number(dowelSize[2])];
    const inFace = long * 0.3;
    tasks.push({
      id: 'dowels',
      title: `Drill Ø ${length(diameter)} for the ${dowels.qty} dowels`,
      detail: `${length(inFace)} deep in the faces, ${length(long - inFace + 1)} in the edges.`,
    });
  }

  // What the other tiers of joinery ask for, read from what they buy.
  const bought = (name: RegExp) => manifest.bom.find((line) => name.test(line.name))?.qty ?? 0;
  const [brackets, cams, tenons, pegs] = [bought(/^corner brackets$/i), bought(/^minifix/i), bought(/^loose tenons$/i), bought(/^drawbore pegs$/i)];
  if (brackets) tasks.push({ id: 'brackets', title: `Mark the ${brackets} corner brackets`, detail: `Hold each one in its corner, and drill a pilot hole Ø ${length(3)} in both wings, ${length(12)} deep.` });
  if (cams) tasks.push({ id: 'cams', title: `Bore Ø ${length(15)} for the ${cams} cam locks`, detail: `With a Forstner bit, ${length(13)} deep and ${length(21)} from the edge. Put tape on the bit as a stop.` });
  if (tenons) tasks.push({ id: 'tenons', title: `Cut the mortises of the ${tenons} oak tenons`, detail: `${formatSize([36, 8], system)}: drill a row of holes, then square them with a chisel.` });
  if (pegs) tasks.push({ id: 'pegs', title: `Drill Ø ${length(10)} for the ${pegs} pegs`, detail: `Offset the hole of each tenon by ${length(1.5)} towards the shoulder: the peg then pulls the joint shut.` });

  tasks.push({ id: 'sand', title: 'Sand every piece', detail: '120, then 180, then 240 grit, along the grain.' });
  return tasks;
}
