import { Download } from 'lucide-react';
import type { LaserSpec, MachineId, TimelineStage } from '../model/assemblySchema';
import { PHASE_LABEL } from '../model/buildTimeline';
import { CUT_SHARE, ENGRAVE_SHARE, MACHINES } from '../model/laserCutting';
import { Choice, Range } from './controls';

export type LaserControls = {
  spec: LaserSpec;
  machine: MachineId;
  onMachine: (machine: MachineId) => void;
  /** How much of the work is done, in percent. */
  percent: number;
  /** Stops there. */
  onPercent: (percent: number) => void;
  onDownload: () => void;
};

/** The bed and the beam: the settings of the job, and the file for the machine. */
export function LaserSheet({ stage, laser }: { stage: TimelineStage; laser: LaserControls }) {
  const { spec, machine, onMachine, percent, onPercent } = laser;
  const doing = percent < ENGRAVE_SHARE * 100 ? 'Engraving' : percent < CUT_SHARE * 100 ? 'Cutting' : 'Cut out';
  const reach = (['x', 'y'] as const).map((axis) => {
    const spans = spec.paths.map(({ xMm, yMm, wMm, hMm }) => (axis === 'x' ? [xMm, xMm + wMm] : [yMm, yMm + hMm]) as [number, number]);
    return Math.round(Math.max(...spans.map(([, to]) => to)) - Math.min(...spans.map(([from]) => from)));
  });
  const facts = [
    ['Bed', `${spec.bedMm.join(' × ')} mm`],
    ['Sheet', `${spec.material}, ${spec.thicknessMm} mm`],
    ['Cut', `${spec.powerCutPct} % at ${spec.speedCutMmS} mm/s`],
    ['Engrave', `${spec.powerEngravePct} % at ${spec.speedEngraveMmS} mm/s`],
    ['Kerf', `${spec.kerfMm} mm`],
    ['Time', `${spec.estMinutes} min`],
  ];
  return (
    <>
      <section className="panel-section" aria-label="Stage">
        <span className="field-label">{PHASE_LABEL[stage.phase]}</span>
        <h2 className="step-title">{stage.title}</h2>
        {stage.description && <p>{stage.description}</p>}
        <Choice
          label="Machine"
          options={Object.entries(MACHINES).map(([id, { label }]) => ({ value: id as MachineId, label }))}
          value={machine}
          onChange={onMachine}
        />
        {stage.phase === 'laser-cut' && <Range label={doing} max={100} value={percent} display={`${percent} %`} onChange={onPercent} />}
        <DownloadLaserSvg onDownload={laser.onDownload} />
      </section>
      <section className="panel-section" aria-label="Laser">
        <dl className="facts">
          {facts.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="muted">
          {`The panels take ${reach.join(' × ')} mm: check that your machine reaches that far. Power, speed and time are a start, so try them on an offcut.`}
        </p>
      </section>
    </>
  );
}

export function DownloadLaserSvg({ onDownload }: Pick<LaserControls, 'onDownload'>) {
  return (
    <button type="button" className="button primary wide" onClick={onDownload}>
      <Download aria-hidden="true" /> Download laser SVG
    </button>
  );
}
