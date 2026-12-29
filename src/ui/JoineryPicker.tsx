import { JOINERY_TIERS, type JoineryFacts, type JoineryTierId } from '../model/joineryTiers';
import { ViewInRoom } from './ViewInRoom';

export type Joinery = { tier: JoineryTierId; onTier: (tier: JoineryTierId) => void; facts: JoineryFacts };

/** How the boards are held together: it changes the hardware, the holes, the tools, the steps and the shopping list. */
export function JoineryPicker({ joinery: { tier, onTier, facts }, onRoom, compact = false }: { joinery: Joinery; onRoom: () => Promise<void>; /** Without what it says of the tier. */ compact?: boolean }) {
  const { joint } = JOINERY_TIERS.find(({ id }) => id === tier)!;
  return (
    <section className="panel-section joinery" aria-label="Joinery tier">
      <div className="joinery-head">
        <h2>Joinery tier</h2>
        <ViewInRoom onOpen={onRoom} compact />
      </div>
      <div className="choice" role="group" aria-label="Joinery tier">
        {JOINERY_TIERS.map(({ id, number, name, joint: how }) => (
          <button key={id} type="button" aria-label={`${number} ${name} · ${how}`} aria-pressed={id === tier} onClick={() => onTier(id)}>
            <span className="tier-number">{number}</span>
            <span>{name}</span>
          </button>
        ))}
      </div>
      {!compact && (
        <>
          <p className="tier-joint">
            <strong>{joint}</strong> <span className="muted">{facts.difficulty}</span>
          </p>
          <p className="muted">
            {facts.demountable}. {facts.metal === 0 ? 'No metal' : `${facts.metal} metal pieces`}. {facts.tools.join(', ')}.
          </p>
        </>
      )}
    </section>
  );
}
