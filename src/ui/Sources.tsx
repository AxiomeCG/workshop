import type { SceneReport, Source } from '../physics/scenePlay';

const SOURCES: { id: Source; label: string }[] = [
  { id: 'physics', label: 'Physics' },
  { id: 'formula', label: 'Formula' },
  { id: 'decorative', label: 'For show' },
];

/** What comes from the physics engine, what from a formula, and what is only drawn. */
export function Sources({ sources }: Pick<SceneReport, 'sources'>) {
  return (
    <dl className="sources">
      {SOURCES.filter(({ id }) => sources[id].length > 0).map(({ id, label }) => (
        <div key={id}>
          <dt className={`source-tag ${id}`}>{label}</dt>
          {sources[id].map((text) => <dd key={text}>{text}</dd>)}
        </div>
      ))}
    </dl>
  );
}
