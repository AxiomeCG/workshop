import { Download } from 'lucide-react';
import type { PrinterId, PrintSpec, TimelineStage } from '../model/assemblySchema';
import { PHASE_LABEL } from '../model/buildTimeline';
import { PRINTERS } from '../model/printing';
import { Choice, Range } from './controls';

export type PrintControls = {
  spec: PrintSpec;
  printer: PrinterId;
  onPrinter: (printer: PrinterId) => void;
  /** How many layers are down, of how many. */
  layer: number;
  total: number;
  /** Stops at that layer. */
  onLayer: (layer: number) => void;
  onDownload: () => void;
};

/** The plate and the layers: what the slicer says, and the file for it. */
export function PrintSheet({ stage, print }: { stage: TimelineStage; print: PrintControls }) {
  const { spec, printer, onPrinter, layer, total, onLayer } = print;
  const { widthMm, depthMm } = PRINTERS[printer];
  const facts = [
    ['Plate', `${widthMm} × ${depthMm} mm`],
    ['Filament', `${spec.filament}, ${spec.grams} g`],
    ['Time', `${spec.printMinutes} min`],
    ['Layers', `${total} of ${spec.layerHeightMm} mm`],
    ['Supports', spec.supports ? 'Yes' : 'None'],
  ];
  return (
    <>
      <section className="panel-section" aria-label="Stage">
        <span className="field-label">{PHASE_LABEL[stage.phase]}</span>
        <h2 className="step-title">{stage.title}</h2>
        {stage.description && <p>{stage.description}</p>}
        <Choice
          label="Printer"
          options={Object.entries(PRINTERS).map(([id, { label }]) => ({ value: id as PrinterId, label }))}
          value={printer}
          onChange={onPrinter}
        />
        {stage.phase === 'print-layers' && <Range label="Layer" max={total} value={layer} display={`${layer} / ${total}`} onChange={onLayer} />}
        <DownloadStl onDownload={print.onDownload} />
      </section>
      <section className="panel-section" aria-label="Print">
        <dl className="facts">
          {facts.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="muted">Weight and time are estimates: your slicer has the last word.</p>
      </section>
    </>
  );
}

export function DownloadStl({ onDownload }: Pick<PrintControls, 'onDownload'>) {
  return (
    <button type="button" className="button primary wide" onClick={onDownload}>
      <Download aria-hidden="true" /> Download STL
    </button>
  );
}
