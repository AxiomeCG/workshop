import { ListChecks } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TryScenario } from '../model/assemblySchema';
import { formatLimit, formatMeasure, type ScenarioResult } from '../physics/scenarioRunner';
import { Choice, Section } from './controls';

/** What the tests said, or why there is nothing yet. */
export type Checks = { state: 'idle' | 'running' | 'failed' } | { state: 'done'; results: ScenarioResult[] };

type Props = {
  scenarios: TryScenario[];
  /** The one on stage. */
  scenario: TryScenario;
  /** Plays it in the 3D view, also when it is the one already there. */
  onPlay: (scenario: TryScenario) => void;
  checks: Checks;
  onRun: () => void;
  /** The same scenario many times: goes right under the checks. */
  crowd?: ReactNode;
  /** The hand of a scenario is on its way. */
  readying?: boolean;
};

/** A piece of furniture has tests, like code: the scenarios of the manifest, and what Box3D says of them. */
export function DesignChecks({ scenarios, scenario, onPlay, checks, onRun, crowd, readying = false }: Props) {
  return (
    <Section title="Design checks">
      <div className="scenarios">
        <Choice
          label="Play a scenario"
          options={scenarios.map(({ id, name }) => ({ value: id, label: name }))}
          value={scenario.id}
          onChange={(id) => onPlay(scenarios.find((candidate) => candidate.id === id)!)}
        />
      </div>
      <p className="muted">{scenario.description}</p>
      {readying && (
        <p role="status" className="muted">
          Getting the hand ready…
        </p>
      )}
      <button type="button" className="button primary wide" disabled={checks.state === 'running'} onClick={onRun}>
        <ListChecks aria-hidden="true" /> {checks.state === 'running' ? 'Running…' : 'Run checks'}
      </button>
      {crowd}
      {checks.state === 'failed' && <p role="alert">The physics engine could not start, so the checks did not run. Try again.</p>}
      {checks.state === 'done' && (
        <table className="checks" aria-label="Results">
          {checks.results.map((result) => (
            <tbody key={result.id}>
              <tr>
                <th scope="rowgroup" colSpan={2}>
                  {result.name}
                </th>
                <td>
                  <Verdict status={result.status} />
                </td>
              </tr>
              {result.assertions.map((one, i) => (
                <tr key={i} className={one.status.toLowerCase()}>
                  <th scope="row">{one.label}</th>
                  <td>{formatMeasure(one.metric, one.measured)}</td>
                  <td>{formatLimit(one)}</td>
                </tr>
              ))}
              {result.expected.map(({ label, status, measured, wanted }) => (
                <tr key={label} className={status.toLowerCase()}>
                  <th scope="row">
                    {label}
                    <small className="muted">{measured}</small>
                  </th>
                  <td colSpan={2}>{wanted}</td>
                </tr>
              ))}
              {result.cause && (
                <tr>
                  <td colSpan={3} className="cause">
                    {result.cause}
                  </td>
                </tr>
              )}
            </tbody>
          ))}
        </table>
      )}
    </Section>
  );
}

function Verdict({ status }: Pick<ScenarioResult, 'status'>) {
  return <strong className={`verdict ${status.toLowerCase()}`}>{status}</strong>;
}

/** The answer in one line, over the 3D view. */
export function ChecksBadge({ results }: { results: ScenarioResult[] }) {
  const passed = results.filter(({ status }) => status === 'PASS').length;
  const status = passed === results.length ? 'PASS' : results.some((one) => one.status === 'FAIL') ? 'FAIL' : 'UNSURE';
  return (
    <p className="hud-checks" role="status" aria-label="Design checks">
      <span>{`Design checks ${passed}/${results.length}`}</span>
      <Verdict status={status} />
    </p>
  );
}
