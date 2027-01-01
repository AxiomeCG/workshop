import { Download, TriangleAlert } from 'lucide-react';
import type { PrinterId, PrintSpec, TimelineStage } from '../model/assemblySchema';
import { PHASE_LABEL } from '../model/buildTimeline';
import type { Plate, PrintPlan } from '../model/printPlates';
import { PRINTERS } from '../model/printing';
import { Choice, Range } from './controls';
import { ChecksSummary, PrintChecks } from './PrintChecks';
import type { PrintChecks as Checks } from './usePrintChecks';

export type PrintControls = {
  spec: PrintSpec;
  printer: PrinterId;
  onPrinter: (printer: PrinterId) => void;
  plan: PrintPlan;
  /** Goes to that plate, in the same phase. */
  onPlate: (number: number) => void;
  /** How many layers of this plate are down, of how many. */
  layer: number;
  total: number;
  /** Stops at that layer. */
  onLayer: (layer: number) => void;
  /** The files of the parts of a plate, or of all of them. */
  onDownload: (plate?: Plate) => void;
  checks: Checks;
};

/** The plate and the layers: what the slicer says, and the files for it. */
export function PrintSheet({ stage, print }: { stage: TimelineStage; print: PrintControls }) {
  const { spec, printer, onPrinter, plan, onPlate, layer, total, onLayer, onDownload, checks } = print;
  const { widthMm, depthMm, heightMm } = PRINTERS[printer];
  const { plate } = stage;
  const parts = plate?.parts ?? [];
  const onBed = stage.phase === 'print-bed';
  const inAll = plan.plates.length > 1 ? ' in all' : '';
  const facts = [
    ['Plate', `${widthMm} × ${depthMm} mm, ${heightMm} mm high`],
    ['Filament', `${spec.filament}, ${spec.grams} g${inAll}`],
    ['Time', `${spec.printMinutes} min${inAll}`],
    ['Layers', `${total} of ${spec.layerHeightMm} mm`],
    ['Supports', spec.supports ? 'Yes' : 'None'],
  ];
  return (
    <>
      <section className="panel-section" aria-label="Stage">
        <span className="field-label">{PHASE_LABEL[stage.phase]}</span>
        <h2 className="step-title">{stage.title}</h2>
        {stage.description && <p>{stage.description}</p>}
        {[...plan.tooLarge, ...plan.moved].map((problem) => (
          <p className="note caution" key={problem}>
            <TriangleAlert aria-hidden="true" />
            <span>{problem}</span>
          </p>
        ))}
        {plate && plate.of > 1 && (
          <Choice
            label="Plate"
            options={plan.plates.map(({ number }) => ({ value: number, label: String(number) }))}
            value={plate.number}
            onChange={onPlate}
          />
        )}
        {stage.phase === 'print-layers' && <Range label="Layer" max={total} value={layer} display={`${layer} / ${total}`} onChange={onLayer} />}
        <div className="printers">
          <Choice
            label="Printer"
            options={Object.entries(PRINTERS).map(([id, { label }]) => ({ value: id as PrinterId, label }))}
            value={printer}
            onChange={onPrinter}
          />
        </div>
        <ChecksSummary checks={checks} plate={onBed ? undefined : plate?.number} />
        <DownloadStl files={parts.length} onDownload={() => onDownload(plate)} />
      </section>
      {onBed && <PrintChecks checks={checks} />}
      {parts.length > 0 && (
        <section className="panel-section" aria-label="On this plate">
          <h2>On this plate</h2>
          <Facts facts={parts.map(({ part, sizeMm: [w, h, d] }) => [part.name, `${[w, d, h].map((side) => Number(side.toFixed(1))).join(' × ')} mm`])} />
          <p className="muted">{`Width × depth × height, as ${parts.length === 1 ? 'it' : 'each part'} lies.`}</p>
        </section>
      )}
      <section className="panel-section" aria-label="Print">
        <Facts facts={facts} />
        <p className="muted">Weight and time are estimates: your slicer has the last word.</p>
      </section>
    </>
  );
}

const Facts = ({ facts }: { facts: string[][] }) => (
  <dl className="facts">
    {facts.map(([name, value], i) => (
      <div key={i}>
        <dt>{name}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);

export function DownloadStl({ files, onDownload }: { files: number; onDownload: () => void }) {
  if (files === 0) return null;
  return (
    <button type="button" className="button primary wide" onClick={onDownload}>
      <Download aria-hidden="true" /> {files === 1 ? 'Download STL' : `Download ${files} STL files`}
    </button>
  );
}
