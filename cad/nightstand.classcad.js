// Workshop nightstand, native ClassCAD v1 build. Run it in an EMPTY drawing (MCP run_script).
// CAD frame: mm, Z up, front towards -Y. Workshop frame: x = X, y = Z, z = -Y.
const A = api.v1.assembly, P = api.v1.part, S = api.v1.sketch, C = api.v1.common;
const R = async call => (await call).result;
const root = await R(A.create({ name: 'nightstand' }));

// Every design value lives in the Params template. The parts mirror what they use.
const design = {
  W: 420, D: 360, LegH: 120, CaseH: 400, T: 18,
  BackT: 6, BackInset: 6, ShelfSet: 6, NicheH: 180,
  Gap: 2, SlideGap: 12.5, BoxT: 15, BoxL: 310, BoxH: 130, BoxBackH: 120, BoxBotT: 6, BoxUp: 14, BotUp: 10,
  NotchW: 110, NotchD: 28, Cham: 1.5,
  LegTop: 34, LegBot: 22, LegInset: 45, LegOver: 10, Splay: '8*C:PI/180',
  IW: 'W-2*T', SideH: 'CaseH-2*T', ShelfD: 'D-BackInset-BackT-ShelfSet',
  FrontW: 'IW-2*Gap', FrontH: 'SideH-NicheH-T-2*Gap',
  BoxIW: 'IW-2*SlideGap-2*BoxT', BoxBotL: 'BoxL-BoxT',
  NotchR: '(NotchW*NotchW/4+NotchD*NotchD)/(2*NotchD)',
};
const STROKE = 240; // slider limits take numbers only
const BIRCH = [222, 190, 140], BIRCH_THIN = [212, 178, 128], OAK = [166, 118, 70];

const params = await R(A.partTemplate({ name: 'Params' }));
await P.expression({ id: params, toCreate: Object.entries(design).map(([name, value]) => ({ name, value })) });

const e = s => s.replace(/\b([A-Z][A-Za-z]*)\b/g, '@expr.$1');
const csys = (id, name, offset = '[0,0,0]', rotation = [0, 0, 0]) => R(P.workCSys({ id, name, offset, rotation }));
const paint = (target, color) => C.setAppearance({ target, color });
const template = async (name, use) => {
  const id = await R(A.partTemplate({ name }));
  await P.expression({ id, toCreate: use.map(n => ({ name: n, value: 'Params.ExpressionSet.' + n })) });
  return id;
};
const panel = async (name, l, w, h, color, extra = []) => {
  const id = await template(name, [...new Set([l, w, h, ...extra])]);
  const body = await R(P.box({ id, name: 'Panel', length: e(l), width: e(w), height: e(h) }));
  if (color) await paint(body, color);
  return { id, mate: await csys(id, 'Mate') };
};

// Carcass
const bottom = await panel('bottom-panel', 'W', 'D', 'T', BIRCH, ['LegH', 'SideH', 'NicheH', 'LegInset', 'ShelfSet', 'BackInset', 'BackT']);
const side = await panel('side-panel', 'T', 'D', 'SideH', BIRCH, ['SlideGap', 'BoxT', 'NicheH', 'Gap', 'BoxUp', 'BotUp']);
const shelf = await panel('mid-shelf', 'IW', 'ShelfD', 'T', BIRCH);
const back = await panel('back-panel', 'IW', 'BackT', 'SideH', BIRCH_THIN);
const top = await panel('top-panel', 'W', 'D', 'T', null, ['Cham']);
const topFace = (await R(P.getGeometryIds({ id: top.id, planes: [{ positions: [[210, 180, 18]] }] }))).planes[0];
await paint(await R(P.chamfer({ id: top.id, name: 'EdgeBreak', references: [topFace], distance1: '@expr.Cham' })), BIRCH);

// Leg: a cone on the splayed axis, cut level at the floor and under the panel. Its foot points to local +X.
const legId = await template('leg', ['LegH', 'LegTop', 'LegBot', 'LegOver', 'Splay']);
const axis = await csys(legId, 'LegAxis', e('[(LegH+LegOver)*tan(Splay),0,-(LegH+LegOver)]'), '[0,-@expr.Splay,0]');
const cone = await R(P.cone({ id: legId, name: 'Taper', references: [axis],
  bDiameter: e('LegBot-(LegTop-LegBot)*LegOver/LegH'), tDiameter: e('LegTop+(LegTop-LegBot)*LegOver/LegH'),
  height: e('(LegH+2*LegOver)/cos(Splay)') }));
const corner = await csys(legId, 'TrimCorner', '[-50,-50,-@expr.LegH]');
const slab = await R(P.box({ id: legId, name: 'LevelCuts', references: [corner], length: 100, width: 100, height: '@expr.LegH' }));
await paint(await R(P.boolean({ id: legId, name: 'LevelledLeg', type: 'INTERSECTION', target: cone, tools: [slab] })), OAK);
const leg = { id: legId, mate: await csys(legId, 'Mate') };

// Drawer front: outline and half-moon pull in one constrained sketch (Front plane: local y = -Z)
const frontId = await template('drawer-front', ['FrontW', 'FrontH', 'T', 'NotchW', 'NotchR']);
const sk = await R(S.create({ id: frontId, planeId: await R(P.getWorkGeometry({ id: frontId, name: 'Front' })), name: 'FrontProfile' }));
const w = 380, h = 162, a = 55, d = 28; // seeds only, the dimensions below drive the shape
const g = await R(S.geometry({ id: sk, genTangency: false, genFixation: false,
  lines: [[0, 0, w, 0], [w, 0, w, -h], [w, -h, w / 2 + a, -h], [w / 2 - a, -h, 0, -h], [0, -h, 0, 0]]
    .map(([x1, y1, x2, y2]) => ({ startPos: [x1, y1, 0], endPos: [x2, y2, 0] })),
  arcsBy3Points: [{ startPos: [w / 2 + a, -h, 0], endPos: [w / 2 - a, -h, 0], midPos: [w / 2, d - h, 0] }] }));
const L = g.lines, arc = g.arcsBy3Points[0], ends = await R(S.getPoints({ id: arc }));
await S.constraint([
  { id: sk, type: 'FIXATION', geomIds: [(await R(S.getPoints({ id: L[0] }))).startId] },
  { id: sk, type: 'HORIZONTAL', geomIds: [ends.startId, ends.endId] },
  { id: sk, type: 'EQUAL_LENGTH', geomIds: [L[2], L[3]] },
]);
for (const dim of [
  { type: 'OFFSET', geomIds: [L[0]], value: '@expr.FrontW' },
  { type: 'OFFSET', geomIds: [L[1]], value: '@expr.FrontH' },
  { type: 'HORIZONTAL_DISTANCE', geomIds: [ends.startId, ends.endId], value: '@expr.NotchW' },
  { type: 'RADIUS', geomIds: [arc], value: '@expr.NotchR' },
]) await S.dimension({ id: sk, ...dim });
const sketch = (await R(S.getGlobalState({ id: sk }))).status;
await paint(await R(P.extrusion({ id: frontId, name: 'FrontPanel', references: [...L, arc], limit2: '@expr.T' })), BIRCH);
const front = { id: frontId, mate: await csys(frontId, 'Mate') };

// Drawer box
const boxSide = await panel('drawer-side', 'BoxT', 'BoxL', 'BoxH', BIRCH_THIN);
const boxBack = await panel('drawer-back', 'BoxIW', 'BoxT', 'BoxBackH', BIRCH_THIN);
const boxBottom = await panel('drawer-bottom', 'BoxIW', 'BoxBotL', 'BoxBotT', BIRCH_THIN, ['BoxT', 'BotUp', 'BoxUp', 'T', 'SlideGap', 'Gap']);

// One fastened joint per fixed part. Its frame sits on the base part and follows the expressions.
// ClassCAD stores instance names with '_' instead of '-'.
const place = (productId, ownerId, name, o = [0, 0, 0]) =>
  R(A.instance({ productId, ownerId, name, transformation: [o, [1, 0, 0], [0, 1, 0]] }));
const fasten = async (owner, base, baseInst, rows) => {
  const ids = {};
  for (const [name, part, offset, turn = 0] of rows) {
    const frame = await csys(base.id, 'to_' + name, e(offset), [0, 0, turn]);
    ids[name] = await place(part.id, owner, name);
    await A.fastened({ id: owner, name: 'fix_' + name, mate1: { path: [baseInst], csys: frame }, mate2: { path: [ids[name]], csys: part.mate } });
  }
  return ids;
};

const drawer = await R(A.assemblyTemplate({ name: 'drawer' }));
await A.setCurrentProduct({ id: drawer });
await fasten(drawer, boxBottom, await place(boxBottom.id, drawer, 'drawer_bottom'), [
  ['drawer_front', front, '[-(BoxT+SlideGap-Gap),-T,-(BotUp+BoxUp)]'],
  ['drawer_left', boxSide, '[-BoxT,0,-BotUp]'],
  ['drawer_right', boxSide, '[BoxIW,0,-BotUp]'],
  ['drawer_back', boxBack, '[0,BoxBotL,0]'],
]);
const carriage = await csys(boxBottom.id, 'SlideCarriage', '[0,0,0]', [Math.PI / 2, 0, 0]);

await A.setCurrentProduct({ id: root });
const base = await place(bottom.id, root, 'bottom_panel', [-210, -180, 120]);
const floor = await csys(bottom.id, 'FloorDatum', e('[W/2,D/2,-LegH]'));
await A.fastenedOrigin({ id: root, name: 'ground', mate1: { path: [base], csys: floor } });
const Q = Math.PI / 4;
const fixed = await fasten(root, bottom, base, [
  ['leg_fl', leg, '[LegInset,LegInset,0]', 5 * Q],
  ['leg_fr', leg, '[W-LegInset,LegInset,0]', 7 * Q],
  ['leg_bl', leg, '[LegInset,D-LegInset,0]', 3 * Q],
  ['leg_br', leg, '[W-LegInset,D-LegInset,0]', Q],
  ['side_left', side, '[0,0,T]'],
  ['side_right', side, '[W-T,0,T]'],
  ['mid_shelf', shelf, '[T,ShelfSet,T+NicheH]'],
  ['back_panel', back, '[T,D-BackInset-BackT,T]'],
  ['top_panel', top, '[0,0,T+SideH]'],
]);

// The drawer slides on the left side panel, along the rail Z axis (world -Y, Workshop +z)
const moving = await place(drawer, root, 'drawer', [-164.5, -162, 362]);
const rail = await csys(side.id, 'SlideRail', e('[T+SlideGap+BoxT,T,NicheH+T+Gap+BoxUp+BotUp]'), [Math.PI / 2, 0, 0]);
const t = await api.tree({ refresh: true });
const inner = t[moving].children.find(i => t[i].link === boxBottom.id);
const slider = await R(A.slider({ id: root, name: 'drawer_slide', mate1: { path: [fixed.side_left], csys: rail },
  mate2: { path: [inner], csys: carriage }, zOffsetLimits: { min: 0, max: STROKE } }));

const md = await R(A.getMetadata({ id: root }));
return { root, sketch, slider, moving, count: md.instanceCount, volume: md.massProperties.volume, box: md.boundingBox };
