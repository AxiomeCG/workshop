/** Whether somebody chose where a model is tried: a described place, or a reason to do without one. */

import { environmentOf, type Manifest, type TryIt } from './assemblySchema';

/** Whether it is tried in a described place, always or in one of its scenarios. */
export const isInPlace = (tryIt: TryIt | undefined): boolean => tryIt !== undefined && [undefined, ...tryIt.scenarios].some((scenario) => environmentOf(tryIt, scenario) !== null);

/** Fewer different words than this say nothing: "n/a", "not needed". */
const REASON_WORDS = 5;
const isReason = (text: string): boolean => new Set([...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)].flatMap(({ segment, isWordLike }) => (isWordLike ? [segment.toLowerCase()] : []))).size >= REASON_WORDS;

/** Why it is tried in no place. Null when it is in one, or when nobody said. */
export const reasonForNone = (tryIt: TryIt | undefined): string | null => (tryIt?.neutral && !isInPlace(tryIt) && isReason(tryIt.neutral) ? tryIt.neutral : null);

export const isPlaceChosen = ({ tryIt }: Manifest): boolean => isInPlace(tryIt) || reasonForNone(tryIt) !== null;

/** To fill in: W, H and D are no JSON, so that it is never published as it is. */
const SKELETON = `"tryIt": {
  "environment": {
    "name": "…", "why": "Assumed: …",
    "room": { "sizeM": [3, 2.4, 3], "walls": { "back": "#DDE5E2" }, "floor": "#A58B6F" },
    "items": [{ "id": "support", "name": "…", "body": "fixed", "shapes": [{ "box": [W, H, D], "atM": [0, H/2, 0], "color": "#C99A68" }] }],
    "object": { "on": "support", "atM": [0, H, 0] }
  },
  "scenarios": [
    { "id": "rest", "name": "Left alone", "description": "Nobody touches it.", "actions": [],
      "assertions": [{ "metric": "maxTiltDeg", "op": "<=", "value": 2, "label": "Tilt at rest" }] },
    { "id": "accident", "name": "…", "description": "…", "actions": [{ "atS": 0.3, "kind": "push", "direction": "side", "multiplier": 1 }],
      "assertions": [], "expect": [{ "item": "object", "check": "stays-on", "on": "support" }] }
  ]
}`;

/** What to write when nobody chose, for whoever publishes it. Null when there is nothing to say. */
export function placeProblem(manifest: Manifest): string | null {
  if (isPlaceChosen(manifest)) return null;
  const { name, tryIt } = manifest;
  const found = !tryIt ? 'it has no `tryIt`' : tryIt.neutral ? `\`tryIt.neutral\` says “${tryIt.neutral}”, which is no reason` : `\`tryIt.environment\` is ${JSON.stringify(tryIt.environment)}, which is no described place`;
  return `“${name}” is not published, and nothing has changed: nobody said where it is used. In its assembly.json, ${found}.

Do not ask: write the most likely place, and what really happens to it there. Fill in the dots, and W, H, D, the size in meters of what it stands on (Y is up). Add the things that are around it, and one more scenario if it helps:

${SKELETON}

All of it is in docs/places.md of the Workshop repository. \`workshop_library\` may have a place that fits: \`"environment": "name@1"\`.
Only if no place would change how it is judged, as for a spare part, say why in \`tryIt.neutral\`, in one sentence of your own: it is shown on screen.`;
}
