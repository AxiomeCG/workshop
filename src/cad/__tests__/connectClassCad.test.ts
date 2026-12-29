import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectClassCad } from '../classcadBridge';
import { FakeSocket, openDrawings, useFakeEngine } from './fakeEngine';

const nobody = () => undefined;

beforeEach(async () => {
  // Loaded before the clock is faked: the bridge imports the SDK on demand.
  await import('@classcad/client');
  useFakeEngine();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('connectClassCad', () => {
  it('reads the session, and leaves nothing behind once disconnected', async () => {
    const session = await connectClassCad({ url: 'ws://engine' }, nobody);
    expect(session.name).toBe('Stand');
    expect(session.parts).toEqual([{ objectId: 1, name: 'Stand' }]);
    expect(openDrawings()).toEqual([session.drawingId]);
    await session.disconnect();
    await session.disconnect();
    expect(FakeSocket.to('engine').isOpen).toBe(false);
    expect(openDrawings()).toEqual([]);
  });

  it('keeps the second attempt when the first one times out after it', async () => {
    const first = connectClassCad({ url: 'ws://silent' }, nobody);
    const firstError = first.catch((error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(6_000);
    const second = await connectClassCad({ url: 'ws://engine' }, nobody);

    await vi.advanceTimersByTimeAsync(6_000);
    expect(await firstError).toMatch(/no answer within 10 seconds/);
    expect(FakeSocket.to('silent').isOpen).toBe(false);
    expect(FakeSocket.to('engine').isOpen).toBe(true);
    expect(openDrawings()).toEqual([second.drawingId]);
    await second.disconnect();
  });

  it('sends each of two attempts made at once to its own address', async () => {
    const [a, b] = await Promise.all([
      connectClassCad({ url: 'ws://engine-a' }, nobody),
      connectClassCad({ url: 'ws://engine-b' }, nobody),
    ]);
    await a.disconnect();
    expect(FakeSocket.to('engine-a').isOpen).toBe(false);
    expect(FakeSocket.to('engine-b').isOpen).toBe(true);
    await b.disconnect();
  });

  it('drops only the attempt that is cancelled, at once', async () => {
    const cancel = new AbortController();
    const first = connectClassCad({ url: 'ws://silent' }, nobody, cancel.signal);
    const firstError = first.catch((error: Error) => error.name);
    await vi.advanceTimersByTimeAsync(100);
    const second = await connectClassCad({ url: 'ws://engine' }, nobody);

    cancel.abort();
    expect(await firstError).toBe('AbortError');
    expect(FakeSocket.to('silent').isOpen).toBe(false);
    expect(FakeSocket.to('engine').isOpen).toBe(true);
    expect(openDrawings()).toEqual([second.drawingId]);
    await second.disconnect();
  });

  it('opens nothing when it is cancelled before it starts', async () => {
    await expect(connectClassCad({ url: 'ws://engine' }, nobody, AbortSignal.abort())).rejects.toThrow();
    expect(FakeSocket.made).toEqual([]);
    expect(openDrawings()).toEqual([]);
  });

  it('says once that the connection is lost, and removes its drawing', async () => {
    const onLost = vi.fn();
    await connectClassCad({ url: 'ws://engine' }, onLost);
    FakeSocket.to('engine').drop();
    await vi.advanceTimersByTimeAsync(0);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(openDrawings()).toEqual([]);
  });

  it('also cleans up and notifies on a clean server close (code 1000)', async () => {
    const onLost = vi.fn();
    await connectClassCad({ url: 'ws://engine' }, onLost);
    FakeSocket.to('engine').closeCleanly();
    await vi.advanceTimersByTimeAsync(0);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(openDrawings()).toEqual([]);
  });

  it('ends a conversion that is cut off, instead of waiting for it', async () => {
    const session = await connectClassCad({ url: 'ws://engine' }, nobody);
    FakeSocket.to('engine').muted = true;
    const converting = session.toAssembly().catch((error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(100);
    FakeSocket.to('engine').drop();
    expect(await converting).toBe('The ClassCAD session was closed.');
  });
});
