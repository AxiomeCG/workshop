// @vitest-environment node
/** The text for whoever draws the part: it has to be enough by itself, without the page. */
import { describe, expect, it } from 'vitest';
import type { Fit } from '../../model/assemblySchema';
import { requestOf } from '../request';
import { modelOf, reportOf, weighed } from './model';
import { box, together } from './shapes';

const MEETS: Fit = { id: 'lever-on-latch', partIds: ['lever', 'latch'], kind: 'touch' };
const short = weighed(modelOf({ lever: box(29.5, 10, 15), latch: box(10, 20, 15, [30, 0, 0]) }, { fits: [MEETS] }));

describe('a request to correct a print', () => {
  it('has what is wrong, where, what to do, and where each number comes from', () => {
    const { notices } = reportOf(short);
    expect(notices.map(({ code }) => code)).toEqual(['out-of-reach']);
    const [x, y, z] = notices[0]!.atMm!;
    expect(requestOf(short.manifest, 'bambu-a1', notices)).toBe(`Correct “Model” (\`model\`), a 3D print in PLA: layers of 0.2 mm, no supports, on a Bambu A1 / P1 / P2S / X1.

1. Out of reach (error), parts \`lever\` and \`latch\`
   “lever” does not reach “latch”: it is 0.5 mm short.
   Where: x ${x}, y ${y}, z ${z} mm in the assembled model, Y up.
   What to do: Bring them together there: 0.5 mm longer, or nearer.
   Numbers: Apart 0.5 mm (from the mesh); Touches up to 0.05 mm (usual value, not measured).

Change nothing else. Then check it again: this must be gone, and nothing new may come in.`);
  });

  it('numbers them when there are several, and names the printer and the supports that were chosen', () => {
    const model = modelOf({ tower: together(box(20, 10, 20), box(8, 8, 8, [6, 13, 6])), thin: box(40, 20, 0.3, [60, 0, 0]) }, { supports: true });
    const { notices } = reportOf(model);
    const text = requestOf(model.manifest, 'prusa-mini', notices.filter(({ level }) => level === 'error'));
    expect(text).toContain('layers of 0.2 mm, with supports, on a Prusa MINI.');
    expect(text).toMatch(/\n\n1\. .+ \(error\), part `\w+`\n/);
    expect(text).toMatch(/\n\n2\. .+ \(error\), part `\w+`\n/);
    expect(text).toMatch(/these must be gone, and nothing new may come in\.$/);
  });

  it('does not make up a place', () => {
    const model = modelOf({ cube: box(40, 40, 40) }, { grams: 90 });
    const text = requestOf(model.manifest, 'bambu-a1', reportOf(model).notices);
    expect(text).toContain('1. Weight (warning), part `cube`');
    expect(text).toContain('The file says 90 g (from the file)');
    expect(text).not.toMatch(/Where:|undefined|NaN/);
  });
});
