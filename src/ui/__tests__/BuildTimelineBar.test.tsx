import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { resolveTimeline, scheduleStage } from '../../model/buildTimeline';
import { planCuts } from '../../model/cutPlan';
import { builtInAssembly } from '../../model/loadAssembly';
import { STORES } from '../../model/storeCatalog';
import { BuildTimelineBar } from '../BuildTimelineBar';

const { manifest } = builtInAssembly();
const plan = planCuts(manifest, STORES[0]!);
const timeline = resolveTimeline(manifest, plan);

afterEach(cleanup);

const show = (index: number, group = 0, playing = false, heldS: number | null = null, fromS = 0) => {
  const onStage = vi.fn();
  const onPlaying = vi.fn();
  render(
    <BuildTimelineBar
      timeline={timeline} index={index} onStage={onStage} schedule={scheduleStage(timeline[index]!, plan)} group={group}
      manifest={manifest} plan={plan} system="metric" heldS={heldS} fromS={fromS} playing={playing} onPlaying={onPlaying}
    />,
  );
  return { onStage, onPlaying };
};
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });

it('has the four chapters, each one opening its first stage', () => {
  const { onStage } = show(4);
  const chapters = within(screen.getByRole('list')).getAllByRole('button');
  expect(chapters.map(({ textContent }) => textContent)).toEqual(['01 Stock', '02 Cut', '03 Prep', '04 Assemble']);
  expect(chapters.map((chapter) => chapter.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'true']);
  chapters.forEach((chapter) => fireEvent.click(chapter));
  expect(onStage.mock.calls).toEqual([[0], [1], [3], [4]]);
});

it('names the tool at work, its size and how often it acts', () => {
  show(3);
  expect(screen.getByTestId('active-tool').textContent).toBe('Hole saw · Ø 32 × 18 mm · 1 hole');
  cleanup();
  show(6, 2);
  expect(screen.getByTestId('active-tool').textContent).toBe('2 × Bar clamp · 420 mm');
});

it('goes back and forth, and stops at both ends', () => {
  const { onStage } = show(1);
  fireEvent.click(button('Next stage'));
  fireEvent.click(button('Previous stage'));
  expect(onStage.mock.calls).toEqual([[2], [0]]);
  cleanup();
  show(0);
  expect(button('Previous stage').disabled).toBe(true);
  cleanup();
  show(timeline.length - 1);
  expect(button('Next stage').disabled).toBe(true);
});

it('plays the full build, and stops it', () => {
  const { onPlaying } = show(0);
  fireEvent.click(button('Play full build'));
  expect(onPlaying).toHaveBeenCalledWith(true);
  cleanup();
  const running = show(0, 0, true);
  fireEvent.click(button('Stop'));
  expect(running.onPlaying).toHaveBeenCalledWith(false);
});

it('stops the bar of the stage where the clock is, and fills it on from there', () => {
  const bar = () => document.querySelectorAll<HTMLElement>('.chapter-stages i')[3]!;
  show(3, 0, false, 4);
  expect(bar().className).toBe('filling held');
  expect(bar().style.getPropertyValue('--from')).toBe('4s');
  cleanup();
  show(3, 0, true, null, 4);
  expect(bar().className).toBe('filling');
  expect(bar().style.getPropertyValue('--from')).toBe('4s');
  cleanup();
  show(3);
  expect(bar().className).toBe('here');
});
