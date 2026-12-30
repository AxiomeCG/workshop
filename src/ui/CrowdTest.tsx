import { UsersRound } from 'lucide-react';
import type { CrowdResult, CrowdRun } from '../physics/crowdTest';
import { FALLEN_DEG } from '../physics/tilt';

export type Crowd = { state: 'idle' | 'running' | 'failed' } | { state: 'done'; result: CrowdResult };

const HOW = { fell: 'falls', 'came off the wall': 'comes off the wall', broke: 'the panel breaks' } as const;
const nameOf = ({ id, loadKg, tiltDeg, how }: CrowdRun) => `Run ${id}: ${loadKg > 0 ? `${loadKg.toFixed(0)} kg, ` : ''}${tiltDeg === null ? '' : `${tiltDeg.toFixed(1)}°, `}${how ? HOW[how] : 'stands'}`;

type Props = {
  crowd: Crowd;
  onRun: () => void;
  /** What each run does in its own way. */
  varies: string[];
  /** A hand plays the scenario. */
  hand?: boolean;
};

/** The scenario on stage, fifty times, each a little different: one dot for each run. */
export function CrowdTest({ crowd, onRun, varies, hand = false }: Props) {
  if (varies.length === 0) {
    return <p className="muted">{hand ? 'No crowd test here: fifty people cannot yet play a scenario that has a hand.' : 'No crowd test here: nothing in this scenario can change, so fifty runs would be the same one.'}</p>;
  }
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
            {`${result.passed} / ${result.total} standing · ${result.survivalPct} %${result.worstTiltDeg === null ? '' : ` · worst tilt of those that stand ${result.worstTiltDeg.toFixed(1)}°`}`}
          </p>
          {result.why && <p>{result.why}</p>}
          <p className="muted">{`Fallen: ${FALLEN_DEG}° or more, or off its support, as in Run checks. The other checks of the scenario are not counted.`}</p>
          <p className="muted">{`Each run changes ${varies.join('; ')}.`}</p>
        </div>
      )}
    </>
  );
}
