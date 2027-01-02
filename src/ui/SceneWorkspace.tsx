/** A described scene on screen: played in 3D, with what it was expected to do and what of it is real. */

import { ChevronDown, ChevronUp, Contrast, Play, RotateCcw, Snail } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import type { LoadedScene } from '../model/loadScene';
import { movedBy } from '../model/sceneFile';
import type { SceneReport } from '../physics/scenePlay';
import type { Playing } from '../scene/SceneStage';
import { Section } from './controls';
import { Logo } from './Logo';
import { ProjectPicker } from './ProjectPicker';
import { Sources } from './Sources';
import { useTheme } from './theme';

const SceneStage = lazy(() => import('../scene/SceneStage'));

type Props = {
  scene: LoadedScene;
  /** What went wrong with the newer file, while this one is still shown. */
  notice?: string;
  /** The other modes, for a scene next to a model. */
  tabs?: ReactNode;
  onDemo: (id: string) => void;
};

export function SceneWorkspace({ scene, notice, tabs, onDemo }: Props) {
  const [theme, toggleTheme] = useTheme();
  const [playing, setPlaying] = useState<Playing>({ run: 0, on: false, slow: false });
  const [report, setReport] = useState<SceneReport | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const [viewResetKey, setViewResetKey] = useState(0);
  const [cameraMoved, setCameraMoved] = useState(false);
  /** It has been found out that things can be taken. */
  const [taken, setTaken] = useState(false);

  // The file has changed: it starts again from the beginning, where it was looked at from.
  const shown = useRef(scene);
  useEffect(() => {
    if (shown.current === scene) return;
    shown.current = scene;
    setReport(null);
    setPlaying((now) => ({ ...now, run: now.run + 1, on: false }));
  }, [scene]);

  const start = () => {
    setReport(null);
    setPlaying((now) => ({ ...now, run: playing.on || report ? now.run + 1 : now.run, on: true }));
  };
  const take = () => {
    setTaken(true);
    setReport(null);
    setPlaying((now) => (now.on ? now : { ...now, on: true }));
  };
  const nameOf = (id: string) => scene.items.find((item) => item.id === movedBy(scene.joints.find((joint) => joint.id === id)!))!.name;
  const toTake = scene.joints.filter(({ byHand }) => byHand).map(({ id }) => nameOf(id));
  const passed = report?.expected.filter(({ status }) => status === 'PASS').length;
  const summary = report && report.expected.length > 0 ? `${passed} of ${report.expected.length} as expected` : playing.on && !report ? 'Playing' : 'Scene';

  return (
    <div className="app" data-view="scene">
      <header className="topbar">
        <div className="brand">
          <Logo />
          <h1>workshop</h1>
        </div>
        <ProjectPicker name={scene.name} title={scene.description} on demoId={null} onDemo={onDemo} />
        {tabs}
        <button type="button" className="button icon theme" aria-label="Dark theme" aria-pressed={theme === 'dark'} onClick={toggleTheme}>
          <Contrast aria-hidden="true" />
        </button>
      </header>

      <main className="stage">
        <Suspense fallback={null}>
          <SceneStage scene={scene} playing={playing} onEnd={setReport} onTake={take} viewResetKey={viewResetKey} onCameraMoved={setCameraMoved} theme={theme} />
        </Suspense>
        {toTake.length > 0 && !taken && <p className="take-hint">{`Drag to move: ${toTake.join(', ')}`}</p>}
        {cameraMoved && (
          <button type="button" className="button reset-view" aria-label="Reset view" onClick={() => setViewResetKey((key) => key + 1)}>
            <RotateCcw aria-hidden="true" />
            <span>Reset view</span>
          </button>
        )}
        <div className="dock" role="toolbar" aria-label="Scene">
          <button type="button" className="main" onClick={start}>
            {playing.on ? <RotateCcw aria-hidden="true" /> : <Play aria-hidden="true" />}
            {playing.on ? 'Play again' : 'Play'}
          </button>
          <button type="button" className="switch" aria-label="Slow motion" title="Slow motion" aria-pressed={playing.slow} onClick={() => setPlaying((now) => ({ ...now, slow: !now.slow }))}>
            <Snail aria-hidden="true" />
            <span>Slow motion</span>
          </button>
        </div>
      </main>

      <aside className={panelOpen ? 'panel' : 'panel closed'} aria-label="Scene">
        <button type="button" className="panel-handle" aria-expanded={panelOpen} aria-controls="panel-content" onClick={() => setPanelOpen(!panelOpen)}>
          <span>{summary}</span>
          {panelOpen ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
        </button>
        <div className="panel-content" id="panel-content">
          {notice && <p className="notice" role="alert">{notice}</p>}
          <section className="panel-section">
            <h2 className="step-title">{scene.name}</h2>
            {scene.description && <p>{scene.description}</p>}
          </section>
          {scene.expect.length > 0 && <Expectations report={report} running={playing.on} byHand={report?.byHand?.map(nameOf)} />}
          {report && <WhatIsNotSure report={report} />}
          {report && <WhatIsReal report={report} />}
          <FromLibrary scene={scene} />
        </div>
      </aside>
    </div>
  );
}

function Expectations({ report, running, byHand }: { report: SceneReport | null; running: boolean; /** What the user has moved. */ byHand: string[] | undefined }) {
  return (
    <Section title="What was expected">
      {!report && <p className="muted" role="status">{running ? 'Playing…' : 'Press Play: the physics engine decides.'}</p>}
      {report && (
        <table className="checks" aria-label="Results">
          <tbody>
            {report.expected.map(({ label, status, measured, wanted, failedAtS }, i) => (
              <tr key={i} className={status.toLowerCase()}>
                <th scope="row">
                  {label}
                  <small className="muted">{measured}{failedAtS !== undefined && `, from ${failedAtS.toFixed(1)} s`}</small>
                  <small className="muted">{`Wanted: ${wanted}`}</small>
                </th>
                <td>
                  <strong className={`verdict ${status.toLowerCase()}`}>{status}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {byHand && <p className="muted">{`You moved this by hand: ${byHand.join(', ')}. These are not the results of the scene alone.`}</p>}
      {report && !report.atRest && <p className="muted">Something was still moving at the end.</p>}
    </Section>
  );
}

/** What the results above do not say already. */
function WhatIsNotSure({ report: { warnings = [], expected } }: { report: SceneReport }) {
  const more = warnings.filter((warning) => !expected.some(({ measured }) => measured.includes(warning.slice(1, -1))));
  if (more.length === 0) return null;
  return (
    <Section title="What is not sure here">
      {more.map((warning) => <p key={warning} className="place-note">{warning}</p>)}
    </Section>
  );
}

function WhatIsReal({ report }: { report: SceneReport }) {
  return (
    <Section title="What is real here">
      <Sources sources={report.sources} />
    </Section>
  );
}

function FromLibrary({ scene }: { scene: LoadedScene }) {
  const used = scene.items.filter(({ from }) => from);
  if (used.length === 0) return null;
  return (
    <Section title="Things used again">
      <ul className="stack">
        {used.map(({ id, name, from }) => (
          <li key={id}>
            <strong>{name}</strong>
            <span className="muted">{` · ${from!.version === null ? 'a draft of this scene' : `from the library, version ${from!.version}`}`}</span>
            {from!.values.filter(({ value }) => typeof value === 'number').map(({ name: param, value, unit }) => (
              <span key={param} className="muted">{` · ${unit ? param.replace(/(Kg|Mm|M|Deg)$/, '') : param} ${value}${unit ? ` ${unit}` : ''}`}</span>
            ))}
          </li>
        ))}
      </ul>
    </Section>
  );
}
