import { useId } from 'react';
import type { Light } from '../model/assemblySchema';
import { MODEL, OVERLAP, type Candidate, type Cell } from '../model/compareFilaments';
import { NOT_MEASURED, type Optics } from '../model/filaments';
import { addsUp, MOST_CONTRAST, problemsOf, WALL_STOPS_CSS, type LightOut } from '../model/lighting';
import { Choice, Range, Section, Toggle } from './controls';

export type Lighting = {
  lights: Light[];
  dark: boolean;
  onDark: (dark: boolean) => void;
  /** The lamps that are off, by id. */
  off: ReadonlySet<string>;
  onLamp: (id: string, on: boolean) => void;
  percent: number;
  onPercent: (percent: number) => void;
  /** The walls in the colors of how much light they let through. */
  walls: boolean;
  onWalls: (walls: boolean) => void;
  /** Their thin and their thick places; undefined while they are read, null when no light comes out through one. */
  wallsMm: [number, number] | null | undefined;
  /** Of the light behind it, what the clearest place lets through. */
  clearest: number;
  /** What the walls may be printed in, for a model that lets light through. */
  filaments: Filaments | undefined;
  /** What is wrong with the lamps. */
  problems: string[];
};

type Filaments = {
  candidates: Candidate[];
  /** The walls that are compared, in millimeters, and that of the model. */
  columnsMm: number[];
  usualMm: number | undefined;
  /** By candidate, then by wall; undefined while it is worked out. */
  rows: Cell[][] | undefined;
  /** What the 3D view shows. */
  shown: Candidate;
  wallMm: number | undefined;
  onPick: (id: string, wallMm: number) => void;
};

/** The lamps of the model: in a lit room or in the dark, on or off, bright or dim, through one filament or another. */
export function LightControls({ lighting, inPlace = false }: { lighting: Lighting; /** It stands in a described place. */ inPlace?: boolean }) {
  const { lights, dark, onDark, off, onLamp, percent, onPercent, walls, onWalls, wallsMm, clearest, filaments, problems } = lighting;
  return (
    <Section title="Lights">
      <Choice
        label="Room light"
        options={[
          { value: 'lit', label: inPlace ? 'As described' : 'Lit room' },
          { value: 'dark', label: inPlace ? 'All else off' : 'Dark room' },
        ]}
        value={dark && !walls ? 'dark' : 'lit'}
        onChange={(value) => {
          onWalls(false);
          onDark(value === 'dark');
        }}
      />
      {lights.map(({ id, name, lumens, kelvin }) => (
        <Toggle key={id} label={`${name} · ${lumens} lm, ${kelvin} K`} checked={!off.has(id)} disabled={walls} onChange={(on) => onLamp(id, on)} />
      ))}
      <Range label="Intensity" min={5} max={100} step={5} value={percent} display={`${percent} %`} disabled={walls || lights.every(({ id }) => off.has(id))} onChange={onPercent} />
      {problems.map((text) => <p key={text} role="alert" className="spacing-warning">{text}</p>)}
      {filaments && (wallsMm === undefined || (wallsMm && !filaments.rows)) && <p role="status">Reading the walls…</p>}
      {filaments && wallsMm && filaments.rows && <FilamentTable lights={lights} filaments={filaments} />}
      {filaments && <Toggle label="Light through the walls" checked={walls} onChange={onWalls} />}
      {walls && wallsMm !== undefined && <WallLegend wallsMm={wallsMm} clearest={clearest} />}
      {inPlace && <p>Worked out: the light that leaves the model. Only drawn: how it falls on this place. The colors and the shadows are there, but the walls do not throw light back, so a real room is a little brighter.</p>}
      <p className="muted">An estimate, to compare designs. The view gets used to the dark, as your eyes do.</p>
      {lights.map(({ id, notes }) => notes && <p key={id} className="muted">{notes}</p>)}
    </Section>
  );
}

const inMm = (mm: number) => `${Number(mm.toFixed(1))} mm`;
const inPercent = (share: number) => (share > 0 && share < 0.01 ? '< 1 %' : `${Math.round(share * 100)} %`);
const inCell = (cell: Cell) => (addsUp(cell) ? inPercent(cell.walls) : 'unsure');

/** Several plastics may have the same source: it is named once. */
const once = (sources: Optics[]): Optics[] =>
  sources.filter((one, i) => sources.findIndex(({ source, status, wavelengthNm }) => source === one.source && status === one.status && wavelengthNm === one.wavelengthNm) === i);

/** What comes out for each filament and each wall, next to each other. Each row says where its numbers come from and how far to trust them; a click shows one in 3D. */
function FilamentTable({ lights, filaments: { candidates, columnsMm, usualMm, rows, shown, wallMm, onPick } }: { lights: Light[]; filaments: Filaments }) {
  const id = useId();
  const result = rows![candidates.indexOf(shown)]![columnsMm.indexOf(wallMm!)];
  return (
    <div className="field filaments">
      <span className="field-label" id={id}>Light that comes out of the whole model, by wall</span>
      <table aria-labelledby={id}>
        <thead>
          <tr>
            {columnsMm.map((mm) => <th key={mm} scope="col" className={mm === usualMm ? 'own' : undefined}>{inMm(mm)}</th>)}
          </tr>
        </thead>
        {candidates.map(({ id, name, sources }, r) => (
          <tbody key={id}>
            <tr>
              <th scope="rowgroup" colSpan={columnsMm.length}>
                <div className="filament-name">
                  <span>{name}</span>
                  <small>
                    {sources.length === 0 && NOT_MEASURED}
                    {once(sources).map(({ status, wavelengthNm, source, url }) => (
                      <SourceLink key={source} url={url} title={source}>{`${status}, ${wavelengthNm} nm`}</SourceLink>
                    ))}
                  </small>
                </div>
              </th>
            </tr>
            {sources.length > 0 && (
              <tr>
                {columnsMm.map((mm, c) => (
                  <td key={mm}>
                    <button type="button" aria-pressed={id === shown.id && mm === wallMm} aria-label={`${name}, ${inMm(mm)}: ${inCell(rows![r]![c]!)}`} onClick={() => onPick(id, mm)}>
                      {inCell(rows![r]![c]!)}
                    </button>
                  </td>
                ))}
              </tr>
            )}
            {sources.map(
              (one, i) =>
                // Those of a filament that has its own row are there.
                one.notes && !candidates.slice(r + 1).some(({ sources }) => sources.includes(one)) && (
                  <tr key={i}>
                    <td colSpan={columnsMm.length} className="filament-notes">{one.notes}</td>
                  </tr>
                ),
            )}
          </tbody>
        ))}
      </table>
      <p>{OVERLAP}</p>
      <p className="muted">The table is for the whole model, not for one flat wall: what a wall throws back gets another try, or is lost inside.</p>
      {result && !addsUp(result) && <p role="status">{problemsOf(lights, [result]).join(' ')}</p>}
      {result && addsUp(result) && <Result candidates={candidates} shown={shown} result={result} asModeled={wallMm === usualMm} />}
    </div>
  );
}

const SourceLink = ({ url, title, children }: { url?: string; title: string; children: string }) =>
  url ? <a href={url} target="_blank" rel="noreferrer" title={title}>{children}</a> : <span title={title}>{children}</span>;

/** From this share on, the light that no wall has turned may show where the lamp is. Nobody measured it: it is a warning, and a print decides. */
const SHOWS_LAMP = 0.2;

function Result({ candidates: [own], shown, result, asModeled }: { candidates: Candidate[]; shown: Candidate; result: LightOut; asModeled: boolean }) {
  const { walls, open, contrast, straight } = result;
  return (
    <>
      <p role="status">
        <strong>{inPercent(walls)}</strong>
        {` of the light comes out through the walls${open >= 0.01 ? `, and ${inPercent(open)} where nothing is in the way` : ''}. The bright places are ${contrast < MOST_CONTRAST ? contrast.toFixed(1) : `over ${MOST_CONTRAST}`} times as bright as the dark ones. `}
        {`${inPercent(straight)} of what comes out was not turned by the wall: `}
        {straight >= SHOWS_LAMP ? 'the lamp may show through as a bright spot, which the view does not draw.' : 'the lamp should hardly show through.'}
      </p>
      {own!.sources.length === 0 && shown.id !== MODEL && <p>{`“${own!.name}” was not measured: this is what ${shown.name} would do.`}</p>}
      {once(shown.sources).map(({ source, url }, i) => (
        <p key={i} className="muted">
          {'Estimate from: '}
          <SourceLink url={url} title={source}>{source}</SourceLink>.
        </p>
      ))}
      <p className="muted">
        {`The color is that of the model: other colors of light were not measured.${asModeled ? '' : ' The shape stays as modeled.'}`}
      </p>
    </>
  );
}

function WallLegend({ wallsMm, clearest }: { wallsMm: [number, number] | null; clearest: number }) {
  if (wallsMm === null) return <p>No light comes out through a wall of this model.</p>;
  const [thin, thick] = wallsMm.map(inMm);
  return (
    <>
      <div className="legend" role="img" aria-label={`From no light through a wall to ${inPercent(clearest)} of it`}>
        <span>{inPercent(0)}</span>
        <span className="legend-bar" style={{ background: `linear-gradient(90deg, ${WALL_STOPS_CSS.join(', ')})` }} />
        <span>{inPercent(clearest)}</span>
      </div>
      <p className="muted">{`How much of the light behind each place goes through. The walls around the lamps are ${thin === thick ? thin : `${thin} to ${thick}`} thick.`}</p>
    </>
  );
}
