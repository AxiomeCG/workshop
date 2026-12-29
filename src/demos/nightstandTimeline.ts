/**
 * The build of the nightstand, as an agent stages it: every hole, screw and clamp at its real place.
 *
 * The two nightstands (the ClassCAD bundle and the built-in one) are the same box with other joints. The timeline of
 * `public/demos/nightstand/assembly.json` is the output of this file for `CLASSCAD_NIGHTSTAND`; a test keeps them equal.
 */

import type { Operation, TimelineStage, Vec3 } from '../model/assemblySchema';

export type NightstandJoints = {
  /** Middle of the drawer sides above the floor. */
  drawerSideY: number;
  /** Depth of the finger pull below the top edge of the drawer front. */
  pullDepthMm: number;
  /** Where the dowels of a side go, along its depth. */
  dowelZ: number[];
  shelf: 'screws' | 'dowels';
  front: 'screws' | 'dowels';
  /** Across the back and above the floor. */
  backScrews: [number, number][];
};

export const CLASSCAD_NIGHTSTAND: NightstandJoints = {
  drawerSideY: 0.417,
  pullDepthMm: 28,
  dowelZ: [-0.13, 0, 0.13],
  shelf: 'screws',
  front: 'dowels',
  backScrews: [[-0.12, 0.327], [0, 0.327], [0.12, 0.327]],
};

const UP: Vec3 = [0, 1, 0];
const DOWN: Vec3 = [0, -1, 0];
const LEFT: Vec3 = [-1, 0, 0];
const RIGHT: Vec3 = [1, 0, 0];
const FRONT: Vec3 = [0, 0, 1];
const BACK: Vec3 = [0, 0, -1];

const SHELF_Y = 0.327;
/** A 40 mm dowel: 12 mm in the face of an 18 mm panel, 28 mm and some room for glue in the edge of the other. */
const IN_FACE_MM = 12;
const IN_EDGE_MM = 29;
const HOLE_SAW_MM = 32;
const SHELF_SCREW_Z = [-0.06, 0, 0.06];
const SLIDE_SCREW_Z = [0.13, 0, -0.1];

export function nightstandTimeline(joints: NightstandJoints): TimelineStage[] {
  const { drawerSideY, pullDepthMm, dowelZ, shelf, front, backScrews } = joints;
  const middles: Record<string, Vec3> = {
    'bottom-panel': [0, 0.129, 0],
    'top-panel': [0, 0.511, 0],
    'side-left': [-0.201, 0.32, 0],
    'side-right': [0.201, 0.32, 0],
    'mid-shelf': [0, SHELF_Y, 0.003],
    'back-panel': [0, 0.32, -0.171],
    'drawer-left': [-0.172, drawerSideY, 0.007],
    'drawer-right': [0.172, drawerSideY, 0.007],
    'drawer-bottom': [0, drawerSideY - 0.052, 0.0145],
    'drawer-front': [0, 0.419, 0.171],
  };
  /** From a point of the nightstand to a point of one of its parts. */
  const on = (partId: string, [x, y, z]: Vec3, normal: Vec3, callout: string) => {
    const middle = middles[partId]!;
    return { partId, atLocalM: [x, y, z].map((value, i) => Number((value - middle[i]!).toFixed(5)) + 0) as Vec3, normal, callout };
  };
  const drill = (diameterMm: number, depthMm: number, ...place: Parameters<typeof on>): Operation => ({
    kind: 'drill', toolId: 'drill-driver', ...on(...place), diameterMm, depthMm,
  });
  type Fasten = Extract<Operation, { kind: 'fasten' }>;
  const fasten = (toolId: Fasten['toolId'], ...place: Parameters<typeof on>): Fasten => ({ kind: 'fasten', toolId, ...on(...place) });
  /** While the parts of the step still wait outside. */
  const before = (operation: Fasten): Fasten => ({ ...operation, beforeInsert: true });

  const sides = [
    { id: 'side-left', drawer: 'drawer-left', x: -0.201, outer: LEFT, inner: RIGHT },
    { id: 'side-right', drawer: 'drawer-right', x: 0.201, outer: RIGHT, inner: LEFT },
  ];
  /** `x` of a face of a side: 9 mm from its middle. */
  const face = (x: number, normal: Vec3) => x + 0.009 * normal[0];
  const legs = [[-0.165, 0.135], [0.165, 0.135], [-0.165, -0.135], [0.165, -0.135]] as const;
  const legScrews = legs.flatMap(([x, z]) => [-0.007, 0.007].map((offset): Vec3 => [x + offset, 0.138, z]));
  const drawerDowelY = [drawerSideY - 0.04, drawerSideY + 0.04];
  /** Through the drawer sides, into the ends of the drawer back. */
  const drawerScrews = sides.flatMap(({ drawer, x, outer }) =>
    [-0.035, 0.035].map((dy) => ({ drawer, at: [Math.sign(x) * 0.1795, drawerSideY + dy, -0.1405] as Vec3, outer })),
  );

  const prep: Operation[] = [
    {
      kind: 'hole-saw', toolId: 'hole-saw',
      ...on('drawer-front', [0, 0.5 - (pullDepthMm - HOLE_SAW_MM / 2) / 1000, 0.18], FRONT, 'Finger pull, then follow the line with a jigsaw'),
      diameterMm: HOLE_SAW_MM, depthMm: 18,
    },
    ...(front === 'dowels'
      ? [
          ...sides.flatMap(({ x }) =>
            drawerDowelY.map((y) => drill(8, IN_FACE_MM, 'drawer-front', [Math.sign(x) * 0.172, y, 0.162], BACK, 'Dowels, inner face')),
          ),
          ...sides.flatMap(({ drawer, x }) =>
            drawerDowelY.map((y) => drill(8, IN_EDGE_MM, drawer, [Math.sign(x) * 0.172, y, 0.162], FRONT, 'Dowels, front edge')),
          ),
        ]
      : []),
    ...drawerScrews.map(({ drawer, at, outer }) => drill(4, 15, drawer, at, outer, 'Screws of the drawer back, through')),
    ...sides.flatMap(({ id, x }) => dowelZ.map((z) => drill(8, IN_EDGE_MM, id, [x, 0.138, z], DOWN, 'Dowels, bottom edge'))),
    ...sides.flatMap(({ id, x }) => dowelZ.map((z) => drill(8, IN_EDGE_MM, id, [x, 0.502, z], UP, 'Dowels, top edge'))),
    ...(shelf === 'screws'
      ? sides.flatMap(({ id, x, outer }) =>
          SHELF_SCREW_Z.map((z) => drill(4, 18, id, [face(x, outer), SHELF_Y, z], outer, 'Screws of the shelf, through')),
        )
      : [
          ...sides.flatMap(({ id, x, inner }) =>
            dowelZ.map((z) => drill(8, IN_FACE_MM, id, [face(x, inner), SHELF_Y, z], inner, 'Dowels of the shelf, inner face')),
          ),
          ...sides.flatMap(({ x, outer }) =>
            dowelZ.map((z) => drill(8, IN_EDGE_MM, 'mid-shelf', [Math.sign(x) * 0.192, SHELF_Y, z], outer, 'Dowels, end of the shelf')),
          ),
        ]),
    ...sides.flatMap(({ x }) => dowelZ.map((z) => drill(8, IN_FACE_MM, 'bottom-panel', [x, 0.138, z], UP, 'Dowels of the sides'))),
    ...legScrews.map((at) => drill(4, 18, 'bottom-panel', at, UP, 'Screws of the legs, through')),
    ...sides.flatMap(({ x }) => dowelZ.map((z) => drill(8, IN_FACE_MM, 'top-panel', [x, 0.502, z], DOWN, 'Dowels, under the top'))),
    { kind: 'sand', toolId: 'orbital-sander', partId: 'top-panel', callout: '120, then 180, then 240 grit' },
  ];

  const assemble: Omit<TimelineStage, 'phase' | 'step'>[] = [
    {
      title: 'Fit the bottom panel on the legs',
      operations: legScrews.map((at) => fasten('drill-driver', 'bottom-panel', at, UP, 'Screws 4 × 40 mm, 2 per leg')),
    },
    {
      title: 'Raise the sides',
      operations: [
        ...sides.map(({ x }) => fasten('wood-glue', 'bottom-panel', [x, 0.138, 0], UP, 'Glue the dowels and the joint')),
        ...sides.flatMap(({ id, x }) => [-0.1, 0.1].map((z) => fasten('mallet', id, [x, 0.502, z], UP, 'Knock the side home'))),
      ],
    },
    {
      title: 'Slide in the middle shelf',
      operations: [
        ...sides.map(({ id, x, inner }) => fasten('wood-glue', id, [face(x, inner), SHELF_Y, 0.06], inner, 'Glue the line of the shelf')),
        {
          kind: 'clamp', toolId: 'bar-clamp', partIds: ['side-left', 'mid-shelf', 'side-right'], spanMm: 420,
          callout: 'Until the glue is dry',
        },
        ...(shelf === 'screws'
          ? sides.flatMap(({ id, x, outer }) =>
              SHELF_SCREW_Z.map((z) => fasten('drill-driver', id, [face(x, outer), SHELF_Y, z], outer, 'Screws 4 × 40 mm')),
            )
          : []),
      ],
    },
    {
      title: 'Close the back',
      operations: backScrews.map(([x, y]) => fasten('drill-driver', 'back-panel', [x, y, -0.174], BACK, 'Screws of the back')),
      camera: { position: [1.15, 0.85, -1.75], target: [0, 0.27, 0] },
    },
    {
      title: 'Set the top',
      operations: [
        ...sides.map(({ id, x }) => fasten('wood-glue', id, [x, 0.502, 0], UP, 'Glue the dowels and the joint')),
        { kind: 'clamp', toolId: 'bar-clamp', partIds: ['bottom-panel', 'top-panel'], spanMm: 400, callout: 'Until the glue is dry' },
      ],
    },
    {
      title: 'Build the drawer box',
      operations: [
        ...sides.flatMap(({ id, x, inner }) =>
          SLIDE_SCREW_Z.map((z) => before(fasten('drill-driver', id, [face(x, inner), drawerSideY, z], inner, 'Slides, 300 mm'))),
        ),
        ...sides.map(({ x, outer }) =>
          fasten('wood-glue', 'drawer-bottom', [Math.sign(x) * 0.1645, drawerSideY - 0.052, 0.0145], outer, 'Glue the edges of the bottom'),
        ),
        // The sides of the carcass leave no room for a drill once the box is in.
        ...drawerScrews.map(({ drawer, at, outer }) => before(fasten('drill-driver', drawer, at, outer, 'Screws 4 × 40 mm, into the drawer back'))),
      ],
    },
    {
      title: 'Mount the front and hang the drawer',
      operations: [
        ...sides.map(({ drawer, x }) => fasten('wood-glue', drawer, [Math.sign(x) * 0.172, drawerSideY, 0.162], FRONT, 'Glue the front edges')),
        ...(front === 'dowels'
          ? sides.map(({ x }) => fasten('mallet', 'drawer-front', [Math.sign(x) * 0.15, 0.419, 0.18], FRONT, 'Knock the front home'))
          : sides.flatMap(({ x }) =>
              [0.38, 0.44].map((y) => fasten('drill-driver', 'drawer-front', [Math.sign(x) * 0.13, y, 0.162], BACK, 'Screws, from inside')),
            )),
      ],
    },
  ];

  return [
    {
      phase: 'stock',
      title: 'Lay out the boards',
      description: 'Birch plywood and one oak batten, as the store sells them. Measure each board before you mark it.',
      operations: [{ kind: 'layout-stock' }],
    },
    {
      phase: 'cut',
      title: 'Cut the panels',
      description: 'Follow the red lines, edge to edge, with a guide rail. Keep the large offcuts.',
      operations: [{ kind: 'saw-cut', toolId: 'circular-saw', target: 'sheets' }],
    },
    {
      phase: 'cut',
      title: 'Cut the legs',
      description: 'Four blanks from the oak batten. Then taper them, and cut both ends at the angle of the legs.',
      operations: [{ kind: 'saw-cut', toolId: 'miter-saw', target: 'bars' }],
    },
    {
      phase: 'prep',
      title: 'Drill, open the handle, sand',
      description: 'Drill while the pieces are flat: every hole is marked at its place, with its diameter and depth.',
      operations: prep,
    },
    ...assemble.map((stage, i): TimelineStage => ({ phase: 'assemble', step: i + 1, ...stage })),
  ];
}
