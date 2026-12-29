import { beforeEach, expect, it, vi } from 'vitest';
import { createFoley } from '../foley';

let started: number;
let now: number;
const param = () => ({ value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
const node = () => ({ connect: vi.fn((next: unknown) => next), start: vi.fn(() => void started++), stop: vi.fn() });
const fakeContext = () => ({
  sampleRate: 8000,
  destination: {},
  get currentTime() {
    return now;
  },
  resume: vi.fn(async () => {}),
  close: vi.fn(async () => {}),
  createBuffer: (_: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
  createBufferSource: () => ({ ...node(), buffer: null }),
  createOscillator: () => ({ ...node(), frequency: param() }),
  createBiquadFilter: () => ({ ...node(), frequency: param(), Q: param() }),
  createGain: () => ({ ...node(), gain: param() }),
});

beforeEach(() => {
  started = 0;
  now = 1;
});

it('makes no audio context, and no sound, before the user turns it on', () => {
  const make = vi.fn(fakeContext);
  const foley = createFoley(make as never);
  foley.play('thud');
  expect(make).not.toHaveBeenCalled();
  foley.setOn(true);
  expect(make).toHaveBeenCalledTimes(1);
  foley.play('thud');
  expect(started).toBeGreaterThan(0);
});

it('is quiet again once turned off, and frees the context at the end', () => {
  const context = fakeContext();
  const foley = createFoley((() => context) as never);
  foley.setOn(true);
  foley.setOn(false);
  foley.play('slide');
  expect(started).toBe(0);
  foley.close();
  expect(context.close).toHaveBeenCalled();
});

it('cracks as an anchor comes out, and lands after it', () => {
  const foley = createFoley(fakeContext as never);
  foley.setOn(true);
  foley.play('crack');
  expect(started).toBe(5);
});

it('does not repeat a sound at each millimeter of a slider', () => {
  const foley = createFoley(fakeContext as never);
  foley.setOn(true);
  foley.play('slide');
  const once = started;
  foley.play('slide');
  expect(started).toBe(once);
  now += 1;
  foley.play('slide');
  expect(started).toBe(2 * once);
});
