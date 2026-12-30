/** Where a model is tried: what was assumed, and what of it is real. */

import { useMemo } from 'react';
import type { Manifest, TryScenario } from '../model/assemblySchema';
import type { LoadedPlace } from '../model/loadPlace';
import { reasonForNone } from '../model/placeChoice';
import { OBJECT } from '../model/sceneFile';
import { actorInTheWay } from '../physics/placeCheck';
import { sourcesOf } from '../physics/scenePlay';
import { Section } from './controls';
import { Sources } from './Sources';

type Props = {
  manifest: Manifest;
  place: LoadedPlace;
  /** The one on stage. */
  scenario?: TryScenario;
};

export function PlaceCard({ manifest, place, scenario }: Props) {
  const inTheWay = useMemo(() => (scenario ? actorInTheWay(place, scenario) : null), [place, scenario]);
  const sources = useMemo(() => {
    const modelKg = manifest.parts.reduce((sum, { massKg }) => sum + massKg, 0);
    const { physics, formula, decorative } = sourcesOf({ ...place, events: scenario?.events ?? [] }, (id) => (id === OBJECT ? modelKg : massOf(place, id)));
    const hand = scenario?.actor && `The ${scenario.actor.assetId === 'workshop-hand' ? 'hand' : 'person'}: it is only drawn, and the push is a knock on the model.`;
    const touches = scenario?.hand && 'The hand: its fingers stop on what they touch, and it pushes and holds with a limited force.';
    return { physics: [...(touches ? [touches] : []), ...physics], formula, decorative: [...(hand ? [hand] : []), ...decorative] };
  }, [manifest, place, scenario]);
  return (
    <Section title="Place">
      <p>
        <strong>{place.name}</strong>
        {place.from && <span className="muted">{` · from the library, ${place.from.replace('@', ', version ')}`}</span>}
      </p>
      {place.why && <p>{place.why}</p>}
      {inTheWay && <p role="status" className="place-note">{inTheWay}</p>}
      <details className="what-is-real">
        <summary>What is real here</summary>
        <Sources sources={sources} />
      </details>
    </Section>
  );
}

/** Why there is no place, for whoever may think otherwise. */
export function NoPlaceCard({ manifest }: Pick<Props, 'manifest'>) {
  const reason = reasonForNone(manifest.tryIt);
  return reason && (
    <Section title="Place">
      <p>
        <strong>No particular place</strong>
      </p>
      <p>{reason}</p>
    </Section>
  );
}

/** Of an item: what it says, or that of the parts it is made of. */
function massOf({ items }: LoadedPlace, id: string): number {
  const { massKg, pieces } = items.find((item) => item.id === id)!;
  return massKg ?? pieces.reduce((sum, piece) => sum + (piece.massKg ?? 0), 0);
}
