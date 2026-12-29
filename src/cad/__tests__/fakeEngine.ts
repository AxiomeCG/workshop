/** A ClassCAD engine behind a fake WebSocket, for the real SDK to talk to. */

import { api } from '@classcad/sdkjs';
import { vi } from 'vitest';

const TREE = {
  root: 1,
  tree: { 1: { id: 1, name: 'Stand', class: 'CC_Part', solids: [2], children: [] } },
};

/** An engine whose address contains `silent` accepts the connection, then never answers. */
export class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static made: FakeSocket[] = [];

  /** The socket of the last connection to an address that contains `part`. */
  static to(part: string): FakeSocket {
    const found = FakeSocket.made.findLast((socket) => socket.url.includes(part));
    if (!found) throw new Error(`No connection to ${part}.`);
    return found;
  }

  /** Set it, and the engine stops answering. */
  muted = false;
  readyState = FakeSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.made.push(this);
    queueMicrotask(() => {
      if (this.readyState !== FakeSocket.CONNECTING) return;
      this.readyState = FakeSocket.OPEN;
      this.onopen?.();
    });
  }

  get isOpen() {
    return this.readyState === FakeSocket.OPEN;
  }

  send(text: string) {
    if (this.muted || this.url.includes('silent')) return;
    const { command, transactionID } = JSON.parse(text) as { command: string; transactionID?: string };
    const result = command === 'GetTree' ? TREE : { sendStructure: true };
    const data = JSON.stringify({ command: 'Result', _transactionID_: transactionID, result });
    queueMicrotask(() => this.isOpen && this.onmessage?.({ data }));
  }

  close() {
    this.readyState = FakeSocket.CLOSED;
  }

  /** The engine goes away. */
  drop() {
    this.readyState = FakeSocket.CLOSED;
    this.onerror?.(new Event('error'));
    this.onclose?.({ code: 1006, reason: 'gone' });
  }

  /** The server closes the session cleanly (code 1000 — WSClient does not emit conn_error). */
  closeCleanly() {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.({ code: 1000, reason: 'session ended' });
  }
}

export function useFakeEngine() {
  FakeSocket.made = [];
  vi.stubGlobal('WebSocket', FakeSocket);
}

/** Ids of the drawings the SDK still holds. */
export const openDrawings = () => api.getState().drawing.ids;
