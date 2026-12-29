/**
 * The live link to ClassCAD: joins a session through `@classcad/client`, lists its parts and turns them into a
 * Workshop assembly. The SDK is large, so it is only loaded when the user connects.
 */

import type { WSClient } from '@classcad/client';
import { Box3, Vector3, type BufferGeometry } from 'three';
import type { Manifest, Part, Vec3 } from '../model/assemblySchema';
import type { Assembly } from '../model/loadAssembly';

export type Connection = { url: string; invite?: string };

/** The fields of a ClassCAD structure node that Workshop reads. */
export type TreeNode = {
  id: number;
  name: string;
  class: string;
  children?: number[];
  /** For an instance: the part or assembly it places. */
  link?: number;
  solids?: number[];
};

export type LivePart = { objectId: number; name: string };

export type LiveSession = {
  drawingId: string | number;
  name: string;
  address: string;
  parts: LivePart[];
  /** Reads the meshes of the session and makes a Workshop assembly of them. */
  toAssembly: () => Promise<Assembly>;
  disconnect: () => Promise<void>;
};

const LOCAL_SESSION_URL = 'ws://127.0.0.1:9098/session';
const CONNECT_TIMEOUT_MS = 10_000;
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];

const NEEDS_LINK = 'This is not an invite link (…?invite=…) or a WebSocket URL (ws://…).';

/** Reads what the user pasted: a share link with `?invite=…`, or the WebSocket URL of an engine. */
export function parseConnection(input: string): Connection {
  const text = input.trim();
  if (!text) throw new Error('Paste an invite link or a WebSocket URL first.');
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error(NEEDS_LINK);
  }
  const invite = url.searchParams.get('invite') ?? undefined;

  if (url.protocol === 'ws:' || url.protocol === 'wss:') {
    const path = url.pathname.replace(/\/+$/, '');
    return { url: `${url.protocol}//${url.host}${path}`, ...(invite ? { invite } : {}) };
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !invite) throw new Error(NEEDS_LINK);
  // A page on this machine is served by the ClassCAD that owns the session. Any other page is joined through the
  // ClassCAD on this machine, which is what the SDK calls DEFAULT_SESSION_URL.
  const isLocal = LOCAL_HOSTS.includes(url.hostname) && url.port !== '';
  return { url: isLocal ? `ws://${url.host}/session` : LOCAL_SESSION_URL, invite };
}

export function describeConnectionError(error: unknown, url: string): string {
  if (error instanceof Error && error.message) return `ClassCAD refused the connection: ${error.message}`;
  const messages = (error as { messages?: { text?: string }[] } | null)?.messages;
  const text = messages?.map((entry) => entry.text).filter(Boolean).join(' ');
  if (text) return `ClassCAD refused the connection: ${text}`;
  const host = url.replace(/^wss?:\/\//, '');
  return `Could not reach ClassCAD at ${host}. Check that the session is open and that the invite is still valid.`;
}

/** The parts placed below `root`: instances of a part with solids, or a lone part. */
export function listParts(tree: Record<number, TreeNode>, root: number): LivePart[] {
  const parts: LivePart[] = [];
  const seen = new Set<number>();
  const visit = (id: number) => {
    const node = tree[id];
    if (!node || seen.has(id)) return;
    seen.add(id);
    const solids = node.link === undefined ? node.solids : tree[node.link]?.solids;
    if (solids && solids.length > 0) parts.push({ objectId: node.id, name: node.name });
    node.children?.forEach(visit);
  };
  visit(root);
  return parts;
}

/** Volume enclosed by a triangle mesh: the sum of the signed tetrahedra to the origin. */
function meshVolume(geometry: BufferGeometry): number {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  let sum = 0;
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(position, index ? index.getX(i) : i);
    b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1);
    c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2);
    sum += a.dot(b.cross(c));
  }
  return Math.abs(sum / 6);
}

const round = (value: number, digits: number) => Number(value.toFixed(digits));
const toVec3 = (vector: Vector3): Vec3 => [vector.x, vector.y, vector.z];

const ASSUMED = {
  id: 'assumed-plywood',
  material: {
    name: 'Assumed: birch plywood',
    color: '#d9b98a',
    roughness: 0.62,
    metalness: 0,
    densityKgM3: 680,
    youngsModulusMPa: 9500,
    yieldStrengthMPa: 38,
  },
};

/** Makes an assembly of ClassCAD meshes (millimeters, Z up): turned to meters, Y up, centered, on the floor. */
export function toAssembly(name: string, items: { name: string; geometry: BufferGeometry }[]): Assembly {
  if (items.length === 0) throw new Error('The ClassCAD session holds no part to convert.');
  const placed = items.map((item) => {
    const geometry = item.geometry.clone().rotateX(-Math.PI / 2).scale(0.001, 0.001, 0.001);
    geometry.computeBoundingBox();
    return { name: item.name, geometry, box: geometry.boundingBox!.clone() };
  });
  const bounds = placed.reduce((box, item) => box.union(item.box), new Box3());
  const middle = bounds.getCenter(new Vector3());
  const size = bounds.getSize(new Vector3());
  const shift = new Vector3(-middle.x, -bounds.min.y, -middle.z);
  const modelCenter = new Vector3(0, size.y / 2, 0);

  const geometries: Assembly['geometries'] = new Map();
  const parts = placed.map(({ name: partName, geometry, box }, i): Part => {
    geometry.translate(shift.x, shift.y, shift.z);
    box.translate(shift);
    const slug = partName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'part';
    const id = `${slug}-${i + 1}`;
    geometries.set(id, geometry);
    const extent = box.getSize(new Vector3()).multiplyScalar(1000);
    const center = box.getCenter(new Vector3());
    const volumeM3 = meshVolume(geometry);
    return {
      id,
      name: partName || `Part ${i + 1}`,
      group: 'carcass',
      materialId: ASSUMED.id,
      file: `parts/${id}.glb`,
      dimensionsMm: { x: round(extent.x, 2), y: round(extent.y, 2), z: round(extent.z, 2) },
      volumeCm3: round(volumeM3 * 1e6, 3),
      massKg: round(volumeM3 * ASSUMED.material.densityKgM3, 4),
      assembledCenterM: toVec3(center),
      explodeOffsetM: toVec3(center.clone().sub(modelCenter).multiplyScalar(0.9)),
      insertOffsetM: [0, Math.max(0.05, size.y * 0.5), 0],
    };
  });
  parts.sort((a, b) => a.assembledCenterM[1] - b.assembledCenterM[1]);

  const manifest: Manifest = {
    schemaVersion: '1.0',
    id: 'classcad-session',
    name,
    source: { engine: 'classcad' },
    units: { mesh: 'meters-yup', dimensions: 'mm' },
    boundsMm: { width: round(size.x * 1000, 2), depth: round(size.z * 1000, 2), height: round(size.y * 1000, 2) },
    materials: { [ASSUMED.id]: ASSUMED.material },
    parts,
    joints: [],
    loadZones: [],
    steps: parts.map((part, i) => ({
      step: i + 1,
      title: `Place ${part.name}`,
      description: 'Order derived from the height of the part in the model.',
      partIds: [part.id],
    })),
    bom: [],
  };
  return {
    manifest,
    geometries,
    source: 'classcad',
    notice: 'Converted from ClassCAD. The material is assumed (birch plywood); joints, load zones and costs are not read.',
  };
}

/** Settles like `promise`, or rejects with the reason of `signal` as soon as it is aborted. */
function orAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/**
 * The SDK has one client factory for the whole page, and calls it a moment after `connect`. Each attempt names its
 * drawing, so that the factory finds the client of that attempt and not of the last one.
 */
const clientMakers = new Map<string, (drawingId: string | number) => WSClient>();
let attempts = 0;

/**
 * Joins a ClassCAD session. Rejects with a sentence that can be shown to the user, or with the reason of `signal`
 * when the caller gives up. However it ends, the connection and the drawing of this attempt are its own to clean up.
 */
export async function connectClassCad(
  connection: Connection,
  onLost: () => void,
  signal: AbortSignal = new AbortController().signal,
): Promise<LiveSession> {
  const [{ BuerliCadFacade, init, WSClient }, { api, getDrawing }] = await Promise.all([
    import('@classcad/client'),
    import('@classcad/sdkjs'),
  ]);
  signal.throwIfAborted();

  const attempt = `Workshop ${++attempts}`;
  const timeout = new AbortController();
  const stop = AbortSignal.any([signal, timeout.signal]);
  let client: WSClient | undefined;
  clientMakers.set(attempt, (drawingId) => {
    stop.throwIfAborted();
    client = new WSClient(connection.url, drawingId, {
      invite: connection.invite,
      identity: { app: 'workshop', name: 'Workshop', kind: 'app' },
    });
    return client;
  });
  init((drawingId) => clientMakers.get(getDrawing(drawingId).name)!(drawingId));

  const facade = new BuerliCadFacade();
  const timer = setTimeout(
    () => timeout.abort(new Error(`no answer within ${CONNECT_TIMEOUT_MS / 1000} seconds.`)),
    CONNECT_TIMEOUT_MS,
  );
  try {
    await orAborted(facade.connect(attempt), stop);
  } catch (error) {
    // The facade waits forever for an engine that does not answer. Removing the drawing also closes its client.
    if (client) api.getState().api.removeDrawing(client.drawingId);
    signal.throwIfAborted();
    throw new Error(describeConnectionError(error, connection.url));
  } finally {
    clearTimeout(timer);
    clientMakers.delete(attempt);
  }

  const { drawingId } = facade;
  const closed = new AbortController();
  let unsubscribe: (() => void) | undefined;
  const close = async () => {
    if (closed.signal.aborted) return;
    closed.abort(new Error('The ClassCAD session was closed.'));
    unsubscribe?.();
    unsubscribe = undefined;
    await facade.destroy();
  };
  const handleLost = () => {
    if (closed.signal.aborted) return;
    onLost();
    void close();
  };
  client?.on('conn_error', handleLost);
  // WSClient skips `conn_error` on clean server closure (1000/1005) and only flips `cad.connection.connected` to false.
  let wasConnected = Boolean(getDrawing(drawingId)?.cad?.connection?.connected);
  unsubscribe = api.subscribe((state) => {
    const connected = Boolean(state.drawing.refs[drawingId]?.cad?.connection?.connected);
    if (wasConnected && !connected) handleLost();
    wasConnected = connected;
  });

  const { tree, root } = getDrawing(drawingId).structure;
  const nodes = tree as unknown as Record<number, TreeNode>;
  const parts = listParts(nodes, Number(root));
  const name = nodes[Number(root)]?.name || 'ClassCAD session';

  const readMeshes = async () => {
    const items: { name: string; geometry: BufferGeometry }[] = [];
    for (const part of parts) {
      for (const geometry of (await facade.createBufferGeometry(part.objectId)) ?? []) {
        items.push({ name: part.name, geometry });
      }
    }
    return items;
  };

  return {
    drawingId,
    name,
    address: connection.url,
    parts,
    // A closed client drops its requests without an answer.
    toAssembly: async () => toAssembly(name, await orAborted(readMeshes(), closed.signal)),
    disconnect: close,
  };
}
