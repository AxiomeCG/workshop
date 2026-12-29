import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { formatDimensions, type Manifest, type Part } from '../model/assemblySchema';
import { SECTION_AXES, type SectionAxis } from '../scene/section';
import { Choice, Range, Section } from './controls';
import { ViewInRoom } from './ViewInRoom';

type Props = {
  manifest: Manifest;
  axis: SectionAxis;
  onAxis: (axis: SectionAxis) => void;
  percent: number;
  onPercent: (percent: number) => void;
  selectedId: string | null;
  onSelect: (partId: string | null) => void;
  onRoom: () => Promise<void>;
};

export function InspectPanel({ manifest, axis, onAxis, percent, onPercent, selectedId, onSelect, onRoom }: Props) {
  const selected = manifest.parts.find((part) => part.id === selectedId);
  return (
    <>
      <Section title="Section Cut">
        <Choice
          label="Axis"
          options={SECTION_AXES.map((value) => ({ value, label: value }))}
          value={axis}
          onChange={onAxis}
        />
        {axis !== 'Off' && (
          <Range label="Section position" max={100} value={percent} display={`${percent} %`} onChange={onPercent} />
        )}
      </Section>
      {selected && <PartSheet manifest={manifest} part={selected} onClose={() => onSelect(null)} />}
      <Section title={`Parts (${manifest.parts.length})`}>
        {!selected && <p className="muted">Pick a part here or in the 3D view.</p>}
        <ul className="part-list">
          {manifest.parts.map((part) => (
            <li key={part.id}>
              <button
                type="button"
                aria-label={part.name}
                aria-pressed={part.id === selectedId}
                onClick={() => onSelect(part.id === selectedId ? null : part.id)}
              >
                <span className="swatch" style={{ background: manifest.materials[part.materialId]!.color }} />
                <span className="part-name">{part.name}</span>
                <span className="muted">{part.group}</span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
      <ViewInRoom onOpen={onRoom} />
    </>
  );
}

function PartSheet({ manifest, part, onClose }: { manifest: Manifest; part: Part; onClose: () => void }) {
  const material = manifest.materials[part.materialId]!;
  const sheet = useRef<HTMLElement>(null);
  // The list is long: picking a part at its end must still show the sheet.
  useEffect(() => {
    // In braces: some browsers return a promise here, which React would take for a cleanup function.
    sheet.current?.scrollIntoView?.({ block: 'nearest' });
  }, [part.id]);
  const rows: [string, string][] = [
    ['Group', part.group],
    ['Dimensions', `${formatDimensions(part.dimensionsMm)} mm`],
    ['Volume', `${part.volumeCm3.toFixed(1)} cm³`],
    ['Mass', part.massKg < 0.1 ? `${(part.massKg * 1000).toFixed(1)} g` : `${part.massKg.toFixed(2)} kg`],
    ['Material', material.name],
    ["Young's modulus (E)", `${material.youngsModulusMPa} MPa`],
    ['Yield strength', `${material.yieldStrengthMPa} MPa`],
  ];
  return (
    <section ref={sheet} className="panel-section sheet" aria-label="Part details">
      <div className="sheet-head">
        <h2>{part.name}</h2>
        <button type="button" className="button icon quiet" aria-label="Close part details" onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      </div>
      <dl className="facts">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {part.notes && <p className="muted">{part.notes}</p>}
    </section>
  );
}
