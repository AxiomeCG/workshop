import { ChevronLeft, ChevronRight, Download, Lightbulb, Pause, Play, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';
import { isLaserCut, isPrinted, printedParts, totalMassKg, type Manifest, type TimelineStage } from '../model/assemblySchema';
import { bomRows, downloadCsv, totalCostEur, type BomRow } from '../model/bomCsv';
import { groupLabel, PHASE_LABEL, type Schedule } from '../model/buildTimeline';
import type { CutPlan } from '../model/cutPlan';
import { STORES, type Store } from '../model/storeCatalog';
import { Choice, Range, Section, Toggle, twoDigits } from './controls';
import { JoineryPicker, type Joinery } from './JoineryPicker';
import { DownloadLaserSvg, LaserSheet, type LaserControls } from './LaserPanel';
import { DownloadStl, PrintSheet, type PrintControls } from './PrintPanel';
import { WallBuildControls, type WallBuild } from './WallControls';

export type BuildView = 'cuts' | 'guide' | 'bom';

const VIEWS: { id: BuildView; label: string }[] = [
  { id: 'cuts', label: 'Prep & Cuts' },
  { id: 'guide', label: 'Guide' },
  { id: 'bom', label: 'BOM' },
];

type Props = {
  manifest: Manifest;
  view: BuildView;
  onView: (view: BuildView) => void;
  /** The Prep & Cuts view. */
  cuts: ReactNode;
  stepIndex: number;
  onStep: (index: number) => void;
  playing: boolean;
  onPlaying: (playing: boolean) => void;
  explode: number;
  onExplode: (percent: number) => void;
  showGhost: boolean;
  onShowGhost: (show: boolean) => void;
  /** The stage of the timeline on screen; none for a model without one. */
  stage?: TimelineStage;
  schedule?: Schedule;
  group: number;
  /** Plays one set-up of the stage and stays on it. */
  onGroup: (group: number) => void;
  plan: CutPlan;
  store: Store;
  onStore: (id: Store['id']) => void;
  /** For what is printed: there is nothing to saw then. */
  print?: PrintControls;
  /** The same for what a laser cuts. */
  laser?: LaserControls;
  /** For panels that can be held together in more than one way. */
  joinery?: Joinery;
  /** For the step that fixes the piece to a wall. */
  wall?: WallBuild;
  onRoom: () => Promise<void>;
};

export function BuildPanel(props: Props) {
  const { view, onView } = props;
  const views = props.print || props.laser ? VIEWS.filter(({ id }) => id !== 'cuts') : VIEWS;
  return (
    <>
      <div className="subtabs" data-count={views.length}>
        {views.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={view === id} onClick={() => onView(id)}>
            {label}
          </button>
        ))}
      </div>
      {/* The step on the wall has a choice of its own, and is read in one go. */}
      {props.joinery && <JoineryPicker joinery={props.joinery} onRoom={props.onRoom} compact={view === 'guide' && props.wall !== undefined} />}
      {view === 'cuts' ? props.cuts : view === 'guide' ? <Guide {...props} /> : <CutList manifest={props.manifest} />}
    </>
  );
}

function Guide(props: Props) {
  const { manifest, stepIndex, onStep, playing, onPlaying, explode, onExplode, showGhost, onShowGhost } = props;
  const { stage, print, laser } = props;
  if (stage && print && stage.phase !== 'assemble') return <PrintSheet stage={stage} print={print} />;
  if (stage && laser && stage.phase !== 'assemble') return <LaserSheet stage={stage} laser={laser} />;
  if (stage && stage.phase !== 'assemble') return <StageSheet {...props} stage={stage} />;
  const count = manifest.steps.length;
  const step = manifest.steps[stepIndex];
  if (!step) return <p className="muted panel-section">This model has no assembly steps.</p>;
  const atEnd = stepIndex >= count - 1;

  return (
    <>
      <section className={props.wall ? 'panel-section on-wall' : 'panel-section'} aria-label="Assembly step">
        <div className="step-controls">
          <button
            type="button"
            className="button icon"
            aria-label="Previous step"
            disabled={stepIndex === 0}
            onClick={() => onStep(stepIndex - 1)}
          >
            <ChevronLeft aria-hidden="true" />
          </button>
          <button
            type="button"
            className="button icon"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={() => onPlaying(!playing)}
          >
            {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="button primary grow"
            aria-label="Next step"
            disabled={atEnd}
            onClick={() => onStep(stepIndex + 1)}
          >
            Next <ChevronRight aria-hidden="true" />
          </button>
        </div>
        <Range
          label="Step"
          min={1}
          max={count}
          value={stepIndex + 1}
          display={`${twoDigits(stepIndex + 1)} / ${twoDigits(count)}`}
          onChange={(value) => onStep(value - 1)}
        />
        <h2 className="step-title">{step.title}</h2>
        {props.wall && <WallBuildControls {...props.wall} />}
        <p>{step.description}</p>
        {step.fasteners && (
          <p className="note">
            <Wrench aria-hidden="true" />
            {step.fasteners}
          </p>
        )}
        {step.tip && (
          <p className="note">
            <Lightbulb aria-hidden="true" />
            {step.tip}
          </p>
        )}
        {print && <DownloadStl files={printedParts(manifest).length} onDownload={() => print.onDownload()} />}
        {laser && <DownloadLaserSvg onDownload={laser.onDownload} />}
      </section>
      <SetUps {...props} />
      <Section title="View">
        <Range label="Explode" max={100} value={explode} display={`${explode} %`} onChange={onExplode} />
        <Toggle label="Show ghost" checked={showGhost} onChange={onShowGhost} />
      </Section>
    </>
  );
}

/** A stage before the assembly: what to do, and with which tools. */
function StageSheet({ stage, ...props }: Props & { stage: TimelineStage }) {
  return (
    <>
      <section className="panel-section" aria-label="Stage">
        <span className="field-label">{PHASE_LABEL[stage.phase]}</span>
        <h2 className="step-title">{stage.title}</h2>
        {stage.description && <p>{stage.description}</p>}
        {stage.phase !== 'prep' && (
          <Choice
            label="Store"
            options={STORES.map(({ id }) => ({ value: id, label: id === 'DE' ? 'DE / CH' : id }))}
            value={props.store.id}
            onChange={props.onStore}
          />
        )}
      </section>
      <SetUps {...props} stage={stage} />
    </>
  );
}

/** Each tool of the stage, in order. A click shows it at work, and stays there. */
function SetUps({ manifest, stage, schedule, group, onGroup, plan, store, explode }: Props) {
  if (!stage || !schedule || schedule.groups.length === 0) return null;
  return (
    <Section title="Tools">
      <ol className="set-ups">
        {schedule.groups.map(({ operations }, i) => {
          const first = operations[0]!;
          const part = 'partId' in first && manifest.parts.find(({ id }) => id === first.partId);
          const detail = [part && part.name, first.callout].filter(Boolean).join(': ');
          return (
            <li key={i}>
              <button type="button" aria-pressed={i === group} disabled={stage.phase === 'assemble' && explode > 0} onClick={() => onGroup(i)}>
                <strong>{groupLabel(operations, manifest, plan, store.system)}</strong>
                {detail && <span className="muted">{detail}</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

const euro = (value: number) => `€${value.toFixed(2)}`;

function CutList({ manifest }: { manifest: Manifest }) {
  const printed = isPrinted(manifest);
  const massKg = totalMassKg(manifest);
  const rows = bomRows(manifest);
  const panels = rows.filter((row) => row.line.category === 'panel');
  const others = rows.filter((row) => row.line.category !== 'panel');
  if (rows.length === 0) return <p className="muted panel-section">This model has no bill of materials.</p>;

  return (
    <>
      <dl className="totals">
        <div>
          <dt>Estimated cost</dt>
          <dd>{euro(totalCostEur(manifest))}</dd>
        </div>
        <div>
          <dt>Total mass</dt>
          <dd>{massKg < 1 ? `${(massKg * 1000).toFixed(0)} g` : `${massKg.toFixed(1)} kg`}</dd>
        </div>
      </dl>
      <Section title={printed ? 'Printed parts' : isLaserCut(manifest) ? 'Laser-cut panels' : 'Panels'}>
        <BomTable rows={panels} detail="Size (mm)" />
      </Section>
      <Section title="Hardware & finish">
        <BomTable rows={others} detail="Spec" />
      </Section>
      <div className="panel-section">
        <button type="button" className="button primary wide" onClick={() => downloadCsv(manifest)}>
          <Download aria-hidden="true" /> {printed ? 'Export Parts CSV' : 'Export Cut List CSV'}
        </button>
      </div>
    </>
  );
}

function BomTable({ rows, detail }: { rows: BomRow[]; detail: string }) {
  return (
    <table className="bom">
      <thead>
        <tr>
          <th scope="col">{`Item, ${detail.toLowerCase()}`}</th>
          <th scope="col">Qty</th>
          <th scope="col">Cost</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ line, cuts }) => (
          <tr key={`${line.name}-${line.spec}`}>
            <th scope="row">
              {line.name}
              {cuts.map((cut) => (
                <span className="size" key={cut.sizeMm.join('x')}>
                  {cuts.length > 1 && <span>{`${cut.qty} × `}</span>}
                  <span>{cut.sizeMm.join(' × ')}</span>
                </span>
              ))}
              <span className="muted">{line.spec}</span>
            </th>
            <td>{line.unit === 'pcs' ? line.qty : `${line.qty} ${line.unit}`}</td>
            <td>{euro(line.estCostEur)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
