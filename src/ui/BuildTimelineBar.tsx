import { ChevronLeft, ChevronRight, Play, Square } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Manifest, TimelineStage } from '../model/assemblySchema';
import { groupLabel, PHASE_LABEL, phasesOf, type Schedule } from '../model/buildTimeline';
import type { CutPlan } from '../model/cutPlan';
import type { UnitSystem } from '../model/storeCatalog';
import { twoDigits } from './controls';

type Props = {
  timeline: TimelineStage[];
  index: number;
  onStage: (index: number) => void;
  /** Of the stage shown: for the length of its bar and the tool at work. */
  schedule: Schedule;
  group: number;
  manifest: Manifest;
  plan: CutPlan;
  system: UnitSystem;
  playing: boolean;
  /** Where Stop left the clock of the stage, and where it last set off. */
  heldS: number | null;
  fromS: number;
  onPlaying: (playing: boolean) => void;
  /** What to read where the tool is, for a stage without tools. */
  readout?: string;
};

/** The whole build under the 3D view, from the boards to the finished piece. */
export function BuildTimelineBar({ timeline, index, onStage, schedule, group, manifest, plan, system, playing, heldS, fromS, onPlaying, readout = '' }: Props) {
  const stage = timeline[index]!;
  const atWork = schedule.groups[group];
  const chapters = phasesOf(manifest).map((phase, i) => ({
    phase,
    number: i + 1,
    stages: timeline.flatMap((one, at) => (one.phase === phase ? [{ title: one.title, at }] : [])),
  })).filter(({ stages }) => stages.length > 0);

  return (
    <section className="timeline" aria-label="Build timeline">
      <div className="timeline-commands">
        <button type="button" className={playing ? 'button play running' : 'button primary play'} onClick={() => onPlaying(!playing)}>
          {playing ? <Square aria-hidden="true" /> : <Play aria-hidden="true" />}
          {playing ? 'Stop' : 'Play full build'}
        </button>
        <button type="button" className="button icon" aria-label="Previous stage" disabled={index === 0} onClick={() => onStage(index - 1)}>
          <ChevronLeft aria-hidden="true" />
        </button>
        <button
          type="button"
          className="button icon"
          aria-label="Next stage"
          disabled={index >= timeline.length - 1}
          onClick={() => onStage(index + 1)}
        >
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
      <p className="timeline-now">{`${twoDigits(index + 1)} / ${twoDigits(timeline.length)} · ${stage.title}`}</p>
      <p className="timeline-tool" data-testid="active-tool">
        {atWork ? groupLabel(atWork.operations, manifest, plan, system) : readout}
      </p>
      <ol className="chapters">
        {chapters.map(({ phase, number, stages }) => (
          <li key={phase} style={{ '--stages': stages.length } as CSSProperties}>
            <button type="button" aria-pressed={stage.phase === phase} onClick={() => onStage(stages[0]!.at)}>
              <span className="chapter-name">
                <span>{twoDigits(number)}</span> {PHASE_LABEL[phase]}
              </span>
              <span className="chapter-stages" aria-hidden="true">
                {stages.map(({ at }) => (
                  <i
                    // A new bar starts from empty.
                    key={at === index ? `${at}-${playing}` : at}
                    className={at < index ? 'done' : at > index ? undefined : playing ? 'filling' : heldS !== null ? 'filling held' : 'here'}
                    style={at === index ? ({ '--time': `${schedule.durationS}s`, '--from': `${heldS ?? fromS}s` } as CSSProperties) : undefined}
                  />
                ))}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
