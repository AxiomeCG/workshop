import { Hand, RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';
import { jointNoun, type Joint, type LoadZone, type Manifest } from '../model/assemblySchema';
import { HEAT_STOPS_CSS } from '../physics/beamStress';
import type { ScenarioResult } from '../physics/scenarioRunner';
import { tiltStatus } from '../physics/tilt';
import { beamFor, LOADS_KG, type PushDirection } from '../physics/physicsSetup';
import type { AnchorCheck } from '../physics/wallAnchorPhysics';
import { Choice, Range, Section, Toggle } from './controls';
import { ChecksBadge } from './DesignChecks';
import { LightControls, type Lighting } from './LightControls';
import { NoPlaceCard } from './PlaceCard';
import { ViewInRoom } from './ViewInRoom';
import { WallCheckCard, WallPicker, type WallPick } from './WallControls';

type Props = {
  manifest: Manifest;
  joints: Joint[];
  /** Meters for a slider, radians for a revolute joint. */
  openings: Record<string, number>;
  onOpening: (jointId: string, value: number) => void;
  removed: Set<string>;
  loadKg: number;
  onLoad: (kg: number) => void;
  zone: LoadZone | undefined;
  onZone: (zoneId: string) => void;
  heatmap: boolean;
  onHeatmap: (on: boolean) => void;
  pushFrom: PushDirection;
  onPushFrom: (direction: PushDirection) => void;
  onPush: () => void;
  onReset: () => void;
  onRoom: () => Promise<void>;
  /** The scenarios of the manifest and their tests. */
  checks?: ReactNode;
  /** For a piece that can hang on a wall. */
  mounting?: Mounting;
  /** Where it is tried, when that place is described. */
  place?: ReactNode;
  /** For a model with lamps. */
  lighting?: Lighting;
};

export type Mounting = WallPick & { hung: boolean; onHung: (hung: boolean) => void };

/** The most that the slider of a hung piece loads. */
const MOST_KG = 45;

/** The usual loads, and the one of a scenario when it is another. */
const loadsWith = (kg: number): number[] => [...new Set([...LOADS_KG, kg])].sort((a, b) => a - b);

export function TryPanel(props: Props) {
  const { manifest, joints, openings, onOpening, removed, loadKg, onLoad, zone, onZone, heatmap, onHeatmap, mounting } = props;
  const loadSlider = <Range label="Load" max={Math.max(MOST_KG, loadKg)} value={loadKg} display={`${loadKg} kg`} onChange={onLoad} />;
  return (
    <>
      {/* Over what scrolls away. */}
      <section className="panel-section try-head">
        <h2>Try it</h2>
        <ViewInRoom onOpen={props.onRoom} compact />
      </section>
      {props.place ?? <NoPlaceCard manifest={manifest} />}
      {props.lighting && <LightControls lighting={props.lighting} inPlace={Boolean(props.place)} />}
      {mounting && (
        <Section title="Mounting">
          <Choice
            label="How it is used"
            options={[
              { value: 'wall', label: 'Wall-mounted' },
              { value: 'floor', label: 'Floor' },
            ]}
            value={mounting.hung ? 'wall' : 'floor'}
            onChange={(value) => mounting.onHung(value === 'wall')}
          />
          {mounting.hung && (
            <>
              <WallPicker mount={manifest.wallMount!} onWall={mounting.onWall} onSize={mounting.onSize} onCount={mounting.onCount} />
              {zone && loadSlider}
              <p className="muted">Typical values for one anchor, fixed in the middle of a sound wall. The data sheet of yours has the last word.</p>
            </>
          )}
        </Section>
      )}
      {props.checks}
      {joints.length > 0 && (
        <Section title="Moving parts">
          {joints.map((joint) => {
            const out = joint.partIds.some((id) => removed.has(id));
            const opening = openings[joint.id] ?? joint.defaultM;
            // In whole millimeters, or in whole degrees.
            const [per, unit] = joint.type === 'revolute' ? [180 / Math.PI, '°'] : [1000, ' mm'];
            const shown = (value: number) => Math.round(value * per);
            const isOpen = opening > (joint.minM + joint.maxM) / 2;
            return (
              <div key={joint.id} className="stack">
                <Range
                  label={joint.name}
                  min={shown(joint.minM)}
                  max={shown(joint.maxM)}
                  value={shown(opening)}
                  display={`${shown(opening)}${unit}`}
                  disabled={out}
                  onChange={(value) => onOpening(joint.id, value / per)}
                />
                <button
                  type="button"
                  className="button wide"
                  disabled={out}
                  onClick={() => onOpening(joint.id, isOpen ? joint.minM : joint.maxM)}
                >
                  {`${isOpen ? 'Close' : 'Open'} ${jointNoun(manifest, joint)}`}
                </button>
                {out && <p className="muted">{`Taken out for this test, to make room above the ${zone?.name.toLowerCase()}.`}</p>}
              </div>
            );
          })}
        </Section>
      )}
      {zone ? (
        <Section title="Load test">
          <Choice
            label="Load on"
            options={manifest.loadZones.map(({ id, name }) => ({ value: id, label: name }))}
            value={zone.id}
            onChange={onZone}
          />
          {/* On a wall, the load has its slider next to the wall. */}
          {!mounting?.hung && (
            <Choice
              label="Weight"
              options={loadsWith(loadKg).map((kg) => ({ value: kg, label: `${kg} kg` }))}
              value={loadKg}
              onChange={onLoad}
            />
          )}
          <Toggle label="Stress Heatmap" checked={heatmap} onChange={onHeatmap} />
        </Section>
      ) : (
        <p className="muted panel-section">This model has no load zone, so there is no load test.</p>
      )}
      <Section title="Stability">
        <Choice
          label="Push from"
          options={[
            { value: 'side', label: 'The left' },
            { value: 'front', label: 'Behind' },
          ]}
          value={props.pushFrom}
          onChange={props.onPushFrom}
        />
        <div className="button-row">
          <button type="button" className="button primary" onClick={props.onPush}>
            <Hand aria-hidden="true" /> Nudge / Push
          </button>
          <button type="button" className="button" onClick={props.onReset}>
            <RotateCcw aria-hidden="true" /> Reset Physics
          </button>
        </div>
      </Section>
    </>
  );
}

const SUPPORT_LABEL: Record<LoadZone['supportType'], string> = {
  'simply-supported': 'Point load at midspan, simple supports',
  'fixed-ends': 'Point load at midspan, clamped ends',
  cantilever: 'Point load at the free end, clamped at the other',
};

/** The numbers of the load test, over the 3D view. */
export function LoadHud({ manifest, zone, loadKg, heatmap, tiltDeg, held = false, results, anchors, fallen = false }: {
  manifest: Manifest;
  zone: LoadZone | undefined;
  loadKg: number;
  heatmap: boolean;
  tiltDeg: number;
  /** By the hand of a scenario: one that leans in a hand does not fall. */
  held?: boolean;
  results: ScenarioResult[] | null;
  /** For a piece on a wall: what its anchors carry, and whether they came out. */
  anchors?: AnchorCheck | null;
  fallen?: boolean;
}) {
  // The load has left what fell.
  const beam = zone && loadKg > 0 && !(anchors && fallen) ? beamFor(manifest, zone, loadKg) : null;
  const status = held ? 'HELD' : tiltStatus(tiltDeg);
  const word = !anchors ? status : fallen ? 'OFF THE WALL' : 'ON THE WALL';
  return (
    <div className={anchors ? 'hud on-wall' : 'hud'}>
      <p className={`hud-tilt ${fallen ? 'tipped' : status.toLowerCase()}`}>
        <span className="dot" aria-hidden="true" />
        <span>{`${word} · Tilt ${tiltDeg.toFixed(1)}°`}</span>
      </p>
      {results && <ChecksBadge results={results} />}
      {anchors && <WallCheckCard check={anchors} fallen={fallen} />}
      {beam && zone && (
        <div role="status" aria-label="Load result" className="hud-load">
          <p className="hud-zone">{`${loadKg} kg on ${zone.name.toLowerCase()}`}</p>
          <p className="hud-values">
            <span>{`Deflection ${beam.deflectionMm.toFixed(2)} mm`}</span>
            <span aria-hidden="true"> · </span>
            <span title="Bending stress">{`${beam.bendingStressMPa.toFixed(1)} MPa`}</span>
            <span aria-hidden="true"> · </span>
            <strong className={`status ${beam.status.toLowerCase()}`} title="Yield strength over bending stress">
              {`${beam.safetyFactor.toFixed(1)}× ${beam.status}`}
            </strong>
          </p>
          {heatmap && (
            <div className="legend">
              <span>0</span>
              <span className="legend-bar" style={{ background: `linear-gradient(90deg, ${HEAT_STOPS_CSS.join(', ')})` }} />
              <span>{`${beam.bendingStressMPa.toFixed(1)} MPa, peak`}</span>
            </div>
          )}
          {heatmap && <p className="hud-note">Red = peak, not failure</p>}
          <p className="hud-note hud-case">{SUPPORT_LABEL[zone.supportType]}</p>
        </div>
      )}
    </div>
  );
}
