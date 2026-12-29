import { UsersRound } from 'lucide-react';
import type { CrowdResult, CrowdRun } from '../physics/crowdTest';

export type Crowd = { state: 'idle' | 'running' | 'failed' } | { state: 'done'; result: CrowdResult };

const nameOf = ({ id, loadKg, tiltDeg, passed, pulledOut }: CrowdRun) =>
  `Run ${id}: ${loadKg > 0 ? `${loadKg.toFixed(0)} kg, ` : ''}${tiltDeg.toFixed(1)}°, ${passed ? 'stands' : pulledOut ? 'comes off the wall' : tiltDeg < 30 ? 'the panel breaks' : 'falls'}`;

/** The scenario on stage, fifty times, each a little different: one dot for each run. */
export function CrowdTest({ crowd, onRun }: { crowd: Crowd; onRun: () => void }) {
  const result = crowd.state === 'done' ? crowd.result : null;
  return (
    <>
      <button type="button" className="button wide" disabled={crowd.state === 'running'} onClick={onRun}>
        <UsersRound aria-hidden="true" /> {crowd.state === 'running' ? 'Running 50 times…' : 'Crowd test (50×)'}
      </button>
      {crowd.state === 'failed' && <p role="alert">The physics engine could not start, so the crowd did not run. Try again.</p>}
      {result && (
        <div className="crowd">
          <div className="crowd-dots" role="img" aria-label={`${result.passed} of ${result.total} runs stand`}>
            {result.runs.map((run) => (
              <i key={run.id} className={run.passed ? undefined : 'fell'} title={nameOf(run)} />
            ))}
          </div>
          <p className={result.failed > 0 ? 'crowd-sum fell' : 'crowd-sum'} data-testid="crowd">
            {`${result.passed} / ${result.total} standing · ${result.survivalPct} % · worst tilt ${result.worstTiltDeg.toFixed(1)}°`}
          </p>
          <p className="muted">Each run plays the scenario with its own load, place, shove and travel of what slides.</p>
        </div>
      )}
    </>
  );
}
