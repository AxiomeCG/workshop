import { Pause, Play } from 'lucide-react';
import { ANCHOR_SIZES, type AnchorSize, type WallAct, type WallMaterialId, type WallMount } from '../model/assemblySchema';
import { ANCHOR_COUNTS, canSpread, wallActSpan } from '../model/wallMount';
import { anchorFor, anchoringOf, groupOf, spacingLabel, WALL_CHOICES, WALLS, type AnchorCheck, type FailureMode } from '../physics/wallAnchorPhysics';
import { Choice, Range } from './controls';

/** The warning in one line: how close they are, how far apart they should be, and what is left of each. */
const groupLabel = (wall: WallMaterialId, spacingMm: number) => `${spacingLabel(spacingMm)} < ${WALLS[wall].criticalSpacingMm} mm · Group ×${groupOf(wall, spacingMm).groupFactor.toFixed(2)}`;

export type WallPick = {
  onWall: (wall: WallMaterialId) => void;
  onSize: (size: AnchorSize) => void;
  onCount: (count: number) => void;
};
type PickerProps = WallPick & { /** As `withWall` made it. */ mount: WallMount };

/** The five walls in one row, then the three anchors of that wall, and how many of them. */
export function WallPicker({ mount, onWall, onSize, onCount }: PickerProps) {
  const { defaultWall: wall, anchorsM } = mount;
  const { anchorCount, minSpacingMm, size } = anchoringOf(mount);
  const { spacingWarning } = groupOf(wall, minSpacingMm);
  return (
    <>
      <div className="walls">
        <Choice label="Wall type" options={WALL_CHOICES} value={wall} onChange={onWall} />
      </div>
      <div className="anchor-picks">
        <Choice label="Anchor size" options={ANCHOR_SIZES.map((value) => ({ value, label: anchorFor(wall, value).short }))} value={size} onChange={onSize} />
        {canSpread(anchorsM) && (
          <Choice
            label="Anchors"
            result={<output className={spacingWarning ? 'spacing tight' : 'spacing'} title="Between two anchors">{spacingLabel(minSpacingMm)}</output>}
            options={ANCHOR_COUNTS.map((value) => ({ value: value as number, label: String(value) }))}
            value={anchorCount}
            onChange={onCount}
          />
        )}
        {spacingWarning && (
          <p className="spacing-warning" title={spacingWarning}>
            {groupLabel(wall, minSpacingMm)}
          </p>
        )}
      </div>
    </>
  );
}

export type WallBuild = PickerProps & {
  /** How far the step is, in percent. */
  percent: number;
  /** Stops there. */
  onPercent: (percent: number) => void;
  playing: boolean;
  onPlaying: (playing: boolean) => void;
};

const DOING: Record<WallAct, string> = { drill: 'Drill', insert: 'Insert', expand: 'Expand', hang: 'Hang' };
const actAt = (percent: number): WallAct => (Object.keys(DOING) as WallAct[]).find((act) => percent < wallActSpan(act)[1] * 100) ?? 'hang';

/** The wall of the last step, and its film: play it, or drag through it. */
export function WallBuildControls({ percent, onPercent, playing, onPlaying, ...picker }: WallBuild) {
  return (
    <>
      <WallPicker {...picker} />
      <div className="wall-film">
        <button type="button" className="button icon" aria-label={playing ? 'Pause the wall film' : 'Play the wall film'} onClick={() => onPlaying(!playing)}>
          {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </button>
        <Range label={DOING[actAt(percent)]} max={100} value={percent} display={`${percent} %`} onChange={onPercent} />
      </div>
    </>
  );
}

export type Verdict = { word: string; tone: 'safe' | 'caution' | 'overload' };

const BROKEN: Record<FailureMode, string> = { shear: 'SHEAR FAIL', pullout: 'PULL-OUT FAIL', combined: 'COMBINED FAIL' };

export function verdictOf({ status, safetyFactor, failureMode }: Pick<AnchorCheck, 'status' | 'safetyFactor' | 'failureMode'>, fallen: boolean): Verdict {
  if (failureMode) return { word: BROKEN[failureMode], tone: 'overload' };
  // It is off the wall, and was used in another way since: nobody knows any more what broke it.
  if (fallen) return { word: 'FAILED', tone: 'overload' };
  // Never rounded up over the limit it is under.
  const times = `${(Math.floor(safetyFactor * 10) / 10).toFixed(1)}×`;
  return status === 'safe' ? { word: `SAFE (${times})`, tone: 'safe' } : { word: `MARGINAL (${times})`, tone: 'caution' };
}

function Gauge({ label, each = false, share, value }: { label: string; /** Of one anchor. */ each?: boolean; share: number; value: string }) {
  // The same limits as the verdict: half of what it holds, and all of it.
  const tone = share > 1 ? 'overload' : share > 0.5 ? 'caution' : 'safe';
  return (
    <div className="gauge">
      <span>
        {label}
        {each && <span className="each">, each</span>}
      </span>
      <span>{value}</span>
      <i role="presentation">
        <i className={tone} style={{ width: `${Math.min(100, share * 100)}%` }} />
      </i>
    </div>
  );
}

/** 15, or 12.2 once the group has taken its share. */
const kg = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

/** What each anchor carries now, of what it holds, over the 3D view. */
export function WallCheckCard({ check, fallen }: { check: AnchorCheck; fallen: boolean }) {
  const { word, tone } = verdictOf(check, fallen);
  const { anchor, anchorCount, minSpacingMm, groupFactor, pullKg, maxPullKg, pullRatio, shearKg, maxShearKg, shearRatio, safetyFactor } = check;
  /** Pull and shear wear the same anchor: what counts is both of them, by the rule of the guides. */
  const together = 1 / safetyFactor;
  return (
    <div role="status" aria-label="Wall anchor check" className={`hud-load hud-wall ${tone}`}>
      <p className="hud-wall-head">
        <span>Wall anchor check</span>
        <strong className={`wall-verdict ${tone}`}>{word}</strong>
      </p>
      <p className="hud-note">{`${anchorCount} × ${anchor.name} · Ø ${anchor.drillMm} mm${Number.isFinite(minSpacingMm) ? ` · ${spacingLabel(minSpacingMm)} spacing` : ''}`}</p>
      {groupFactor < 1 && <p className="hud-group">{groupLabel(check.wall, minSpacingMm)}</p>}
      <Gauge label="Pull-out" each share={pullRatio} value={`${pullKg.toFixed(1)} / ${kg(maxPullKg)} kg`} />
      <Gauge label="Shear" each share={shearRatio} value={`${shearKg.toFixed(1)} / ${kg(maxShearKg)} kg`} />
      <Gauge label="Both together" share={together} value={`${Math.round(together * 100)} %`} />
      <p className="hud-note hud-case">{fallen ? 'It came off. Change the wall, the anchors or the load to hang it again.' : check.advice}</p>
    </div>
  );
}
