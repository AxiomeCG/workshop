/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { fallbackNightstand } from '../../demos/fallbackNightstand';
import { laserBox } from '../../demos/laserBox';
import { nightstandHardware } from '../../demos/nightstandHardware';
import { CLASSCAD_NIGHTSTAND } from '../../demos/nightstandTimeline';
import { parseManifest, totalMassKg, type Manifest } from '../assemblySchema';
import { FILAMENTS, NOT_MEASURED } from '../filaments';
import { loadAssembly } from '../loadAssembly';

const copy = () => structuredClone(fallbackNightstand.manifest) as any;

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

describe('parseManifest', () => {
  it('accepts a manifest that follows the contract', () => {
    expect(parseManifest(copy()).name).toBe('Scandinavian Nightstand');
  });

  it('says which field is wrong', () => {
    const missingName = copy();
    delete missingName.name;
    expect(() => parseManifest(missingName)).toThrow(/name/);

    const badMass = copy();
    badMass.parts[2].massKg = 'heavy';
    expect(() => parseManifest(badMass)).toThrow(/parts\[2\]\.massKg/);

    const badVector = copy();
    badVector.parts[0].insertOffsetM = [0, 1];
    expect(() => parseManifest(badVector)).toThrow(/parts\[0\]\.insertOffsetM/);

    const badSupport = copy();
    badSupport.loadZones[0].supportType = 'magic';
    expect(() => parseManifest(badSupport)).toThrow(/loadZones\[0\]\.supportType/);
  });

  it('refuses another schema version', () => {
    expect(() => parseManifest({ ...copy(), schemaVersion: '2.0' })).toThrow(/schemaVersion/);
    expect(() => parseManifest('<!doctype html>')).toThrow();
  });

  it('refuses references to parts and materials that do not exist', () => {
    const badMaterial = copy();
    badMaterial.parts[0].materialId = 'unobtainium';
    expect(() => parseManifest(badMaterial)).toThrow(/unobtainium/);

    const badStep = copy();
    badStep.steps[0].partIds = ['ghost-leg'];
    expect(() => parseManifest(badStep)).toThrow(/ghost-leg/);
  });

  it('refuses two parts with the same id', () => {
    const twice = copy();
    twice.parts[1].id = twice.parts[0].id;
    expect(() => parseManifest(twice)).toThrow(/leg-fl/);
  });
});

describe('lights', () => {
  const lamp = { id: 'led', name: 'LED', positionM: [0, 0.3, 0], kelvin: 2700, lumens: 40 };

  it('are optional, as the light that comes through a material', () => {
    const { lights, materials } = parseManifest(copy());
    expect(lights).toBeUndefined();
    expect(Object.values(materials).every(({ optics }) => optics === undefined)).toBe(true);
  });

  it('have an id of their own, and are in a part that exists', () => {
    expect(() => parseManifest({ ...copy(), lights: [lamp, lamp] })).toThrow(/lights\[1\]\.id.*"led"/);
    expect(() => parseManifest({ ...copy(), lights: [{ ...lamp, partId: 'ghost' }] })).toThrow(/lights\[0\]\.partId.*"ghost"/);
  });
});

describe('tryIt', () => {
  const change = (edit: (tryIt: any, manifest: any) => void) => {
    const manifest = copy();
    edit(manifest.tryIt, manifest);
    return () => parseManifest(manifest);
  };

  it('is optional: an older manifest is still right', () => {
    const manifest = copy();
    delete manifest.tryIt;
    expect(parseManifest(manifest).tryIt).toBeUndefined();
  });

  it('stages the three scenarios of the nightstand, the same in the bundle and in the built-in model', () => {
    const bundle = JSON.parse(readFileSync('public/demos/nightstand/assembly.json', 'utf8'));
    expect(bundle.tryIt).toEqual(fallbackNightstand.manifest.tryIt);
    const { environment, scenarios } = parseManifest(bundle).tryIt!;
    expect(environment).toBe('grid');
    expect(scenarios.map(({ id, actor }) => [id, actor!.assetId, actor!.clip])).toEqual([
      ['daily-use', 'workshop-hand', 'Grasp'],
      ['side-bump', 'workshop-dummy', 'Push'],
      ['human-scale', 'workshop-dummy', 'Idle'],
    ]);
  });

  it('takes a chair to sit on and a small mechanism to pinch', () => {
    expect(change((t) => (t.scenarios[2].actor.clip = 'Sit'))).not.toThrow();
    expect(change((t) => {
      t.environment = 'workbench';
      Object.assign(t.scenarios[0].actor, { clip: 'Pinch', scale: 0.8, rotationYDeg: 45 });
      t.scenarios[0].actions = [{ atS: 0.5, kind: 'set-load', loadKg: 0.4 }];
    })).not.toThrow();
  });

  it('names the field that is wrong', () => {
    expect(change((t) => (t.environment = 'moon'))).toThrow(/tryIt\.environment must be one of grid, bedroom, workbench/);
    expect(change((t) => (t.scenarios = []))).toThrow(/tryIt\.scenarios/);
    expect(change((t) => (t.scenarios[1].id = 'daily-use'))).toThrow(/scenarios\[1\]\.id must be unique/);
    expect(change((t) => (t.scenarios[0].actor.assetId = 'mannequin'))).toThrow(/scenarios\[0\]\.actor\.assetId/);
    expect(change((t) => (t.scenarios[0].actor.anchorM = [0, 1]))).toThrow(/scenarios\[0\]\.actor\.anchorM/);
    expect(change((t) => (t.scenarios[0].actor.scale = 0))).toThrow(/scale must be a number above 0/);
    expect(change((t) => (t.scenarios[0].actor.followJointId = 'ghost'))).toThrow(/followJointId.*ghost/);
    expect(change((t) => (t.scenarios[0].actions[0].atS = -1))).toThrow(/actions\[0\]\.atS/);
    expect(change((t) => (t.scenarios[0].actions[0].kind = 'explode'))).toThrow(/actions\[0\]\.kind/);
    expect(change((t) => (t.scenarios[0].actions = [{ atS: 0, kind: 'open-joint' }]))).toThrow(/actions\[0\]\.jointId/);
    expect(change((t) => (t.scenarios[0].actions = [{ atS: 0, kind: 'set-load' }]))).toThrow(/actions\[0\]\.loadKg/);
    expect(change((t) => (t.scenarios[0].actions = [{ atS: 0, kind: 'set-load', loadKg: 5, zoneId: 'moon' }]))).toThrow(/zoneId.*moon/);
    expect(change((t) => (t.scenarios[1].actions = [{ atS: 0, kind: 'push', direction: 'up' }]))).toThrow(/actions\[0\]\.direction/);
    expect(change((t) => (t.scenarios[0].assertions = []))).toThrow(/scenarios\[0\]\.assertions/);
    expect(change((t) => (t.scenarios[0].assertions[0].metric = 'beauty'))).toThrow(/assertions\[0\]\.metric/);
    expect(change((t) => (t.scenarios[0].assertions[0].op = '<'))).toThrow(/assertions\[0\]\.op/);
  });

  it('refuses a clip the actor does not have', () => {
    expect(change((t) => (t.scenarios[0].actor.clip = 'Sit'))).toThrow(/actor\.clip must be one of Open, Grasp, Pinch, SidePinch, Push/);
    expect(change((t) => (t.scenarios[2].actions = [{ atS: 0, kind: 'actor-clip', clip: 'Pinch' }]))).toThrow(/clip must be one of Idle, Sit, Reach, Push/);
    expect(change((t) => {
      delete t.scenarios[2].actor;
      t.scenarios[2].actions = [{ atS: 0, kind: 'actor-clip', clip: 'Idle' }];
    })).toThrow(/actor/);
  });

  it('refuses a test that cannot fail: a number for a yes or no, or a strength without a load', () => {
    const only = (assertion: object) => change((t) => (t.scenarios[2].assertions = [{ label: 'x', ...assertion }]));
    expect(only({ metric: 'remainsStanding', op: '==', value: 1 })).toThrow(/value must be true or false/);
    expect(only({ metric: 'remainsStanding', op: '<=', value: true })).toThrow(/op/);
    expect(only({ metric: 'maxTiltDeg', op: '<=', value: true })).toThrow(/value must be a number/);
    expect(only({ metric: 'safetyFactor', op: '>=', value: 5 })).toThrow(/set-load/);
  });

  describe('the JSON Schema says the same as the app', () => {
    const { $defs, properties } = JSON.parse(readFileSync('spec/assembly-schema.json', 'utf8'));
    /** The part of JSON Schema that the scenarios use. A keyword it does not know is an error, not a silent yes. */
    const valid = (schema: any, value: any): boolean =>
      Object.entries<any>(schema).every(([keyword, rule]) => {
        const isObject = typeof value === 'object' && value !== null && !Array.isArray(value);
        switch (keyword) {
          case 'title': case 'description': case 'default': case 'then': case 'else': return true;
          case '$ref': return valid($defs[rule.replace('#/$defs/', '')], value);
          case 'type': return [rule].flat().some((type: string) => (type === 'array' ? Array.isArray(value) : type === 'object' ? isObject : typeof value === type));
          case 'const': return value === rule;
          case 'enum': return rule.includes(value);
          case 'required': return !isObject || rule.every((name: string) => name in value);
          case 'properties': return !isObject || Object.entries(rule).every(([name, one]) => !(name in value) || valid(one, value[name]));
          case 'additionalProperties': return typeof rule !== 'object' || !isObject || Object.entries(value).every(([name, one]) => name in (schema.properties ?? {}) || valid(rule, one));
          case 'items': return !Array.isArray(value) || value.every((one) => valid(rule, one));
          case 'contains': return !Array.isArray(value) || value.some((one) => valid(rule, one));
          case 'minItems': return !Array.isArray(value) || value.length >= rule;
          case 'maxItems': return !Array.isArray(value) || value.length <= rule;
          case 'minimum': return typeof value !== 'number' || value >= rule;
          case 'maximum': return typeof value !== 'number' || value <= rule;
          case 'exclusiveMinimum': return typeof value !== 'number' || value > rule;
          case 'exclusiveMaximum': return typeof value !== 'number' || value < rule;
          case 'minLength': return typeof value !== 'string' || value.length >= rule;
          case 'pattern': return typeof value !== 'string' || new RegExp(rule).test(value);
          case 'oneOf': return rule.filter((one: any) => valid(one, value)).length === 1;
          case 'allOf': return rule.every((one: any) => valid(one, value));
          case 'if': { const next = valid(rule, value) ? schema.then : schema.else; return next === undefined || valid(next, value); }
          default: throw new Error(`This test does not know the keyword ${keyword}.`);
        }
      });

    const lamp = { id: 'led', name: 'LED', positionM: [0, 0.3, 0], kelvin: 2700, lumens: 40 };
    const { lumens: _, ...unlit } = lamp;
    it.each<[string, boolean, unknown[]]>([
      ['a lamp', true, [lamp]],
      ['four lamps, one in a part and with notes', true, [{ ...lamp, partId: 'top-panel', notes: 'A guess.' }, ...['a', 'b', 'c'].map((id) => ({ ...lamp, id }))]],
      ['no lamp', false, []],
      ['five lamps', false, ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...lamp, id }))],
      ['a lamp without its light', false, [unlit]],
      ['a lamp that gives nothing', false, [{ ...lamp, lumens: 0 }]],
      ['a lamp that is hardly red hot', false, [{ ...lamp, kelvin: 900 }]],
      ['a lamp hotter than the sky', false, [{ ...lamp, kelvin: 40000 }]],
      ['a lamp on a flat plan', false, [{ ...lamp, positionM: [0, 0.3] }]],
      ['a lamp that looks up', true, [{ ...lamp, aim: [0, 1, 0] }]],
      ['a lamp that looks at one number', false, [{ ...lamp, aim: 1 }]],
    ])('for %s', (_, right, lights) => {
      expect(valid(properties.lights, lights)).toBe(right);
      if (right) expect(parseManifest({ ...copy(), lights }).lights).toEqual(lights);
      else expect(() => parseManifest({ ...copy(), lights })).toThrow(/lights/);
    });

    const optics = { absorptionPerMm: 0.02, scatteringPerMm: 1, wavelengthNm: 555, status: 'measured', source: 'A lux meter, on our own sample' };
    const { source: _source, ...unsourced } = optics;
    it.each<[string, boolean, unknown]>([
      ['a plastic that was not measured', true, 'not measured'],
      ['a filament of the library', true, 'pla-white'],
      ['numbers with their source', true, optics],
      ['numbers with an address and notes', true, { ...optics, url: 'https://example.org/pla', notes: 'One sample.' }],
      ['a plastic that takes no light', true, { ...optics, absorptionPerMm: 0 }],
      ['a filament that is not in the library', false, 'pla-moon'],
      ['one number alone', false, 0.55],
      ['numbers without their source', false, unsourced],
      ['an empty source', false, { ...optics, source: '' }],
      ['a guess that does not say so', false, { ...optics, status: 'probably' }],
      ['a plastic that turns no light', false, { ...optics, scatteringPerMm: 0 }],
      ['a plastic that gives light', false, { ...optics, absorptionPerMm: -0.1 }],
      ['a light one cannot see', false, { ...optics, wavelengthNm: 900 }],
      ['an address that runs a script', false, { ...optics, url: 'javascript:alert(1)' }],
    ])('for %s', (_, right, value) => {
      const manifest = copy();
      const [id] = Object.keys(manifest.materials) as [string];
      manifest.materials[id].optics = value;
      expect(valid(properties.materials, manifest.materials)).toBe(right);
      if (right) expect(parseManifest(manifest).materials[id]!.optics).toEqual(value);
      else expect(() => parseManifest(manifest)).toThrow(new RegExp(`${id}.*optics`));
    });

    it('for the names of the filaments', () => {
      const [named] = properties.materials.additionalProperties.properties.optics.oneOf;
      expect(named.enum).toEqual([NOT_MEASURED, ...FILAMENTS.map(({ id }) => id)]);
    });

    it('but for a lamp that looks nowhere, which only the app refuses', () => {
      expect(() => parseManifest({ ...copy(), lights: [{ ...lamp, aim: [0, 0, 0] }] })).toThrow(/lights\[0\]\.aim must be a direction/);
    });

    const clip = (name: string) => ({ atS: 0, kind: 'actor-clip', clip: name });
    it.each<[string, boolean, (scenarios: any[]) => void]>([
      ['the scenarios of the nightstand', true, () => {}],
      ['a clip without an actor', false, ([daily]) => delete daily.actor],
      ['no actor, and nothing for it to do', true, ([, , scale]) => { delete scale.actor; scale.actions = [{ atS: 0, kind: 'push' }]; }],
      ['no actor, and no action', true, ([, , scale]) => { delete scale.actor; scale.actions = []; }],
      ['a hand that sits', false, ([daily]) => daily.actions.push(clip('Sit'))],
      ['a dummy that pinches', false, ([, , scale]) => scale.actions.push(clip('Pinch'))],
      ['a dummy that sits', true, ([, , scale]) => scale.actions.push(clip('Sit'))],
      ['a hand that pinches', true, ([daily]) => daily.actions.push(clip('Pinch'))],
      ['a hand that starts with a clip of the dummy', false, ([daily]) => (daily.actor.clip = 'Idle')],
    ])('for %s', (_, right, edit) => {
      const manifest = copy();
      edit(manifest.tryIt.scenarios);
      expect(manifest.tryIt.scenarios.every((scenario: any) => valid($defs.scenario, scenario))).toBe(right);
      if (right) expect(() => parseManifest(manifest)).not.toThrow();
      else expect(() => parseManifest(manifest)).toThrow(/actor|clip/);
    });
  });

  it('moves a revolute joint as well as a slider, once it says where its pin is', () => {
    const turning = { type: 'revolute', maxM: undefined, minM: undefined, defaultM: undefined, minDeg: 0, maxDeg: 90 };
    const only = (more: object) => change((t, manifest) => {
      Object.assign(manifest.joints[0], turning, more);
      delete manifest.hardware;
      t.scenarios.length = 1;
    });
    expect(only({})).toThrow(/joints\[0\]\.pivotM/);
    expect(only({ pivotM: [0, 0.3, 0.18] })).not.toThrow();
  });
});

describe('totalMassKg', () => {
  it('adds up the parts', () => {
    const manifest = parseManifest(copy());
    manifest.parts = manifest.parts.slice(0, 3);
    manifest.parts[0]!.massKg = 1.5;
    manifest.parts[1]!.massKg = 2.25;
    manifest.parts[2]!.massKg = 0.25;
    expect(totalMassKg(manifest)).toBeCloseTo(4);
  });
});

describe('the built-in nightstand', () => {
  const { manifest, createGeometry } = fallbackNightstand;

  it('has every named part of the real one, each with a mesh', () => {
    expect(manifest.parts.map((part) => part.id).sort()).toEqual(
      [
        'leg-fl', 'leg-fr', 'leg-bl', 'leg-br', 'bottom-panel', 'side-left', 'side-right', 'mid-shelf',
        'back-panel', 'top-panel', 'drawer-front', 'drawer-left', 'drawer-right', 'drawer-back', 'drawer-bottom',
      ].sort(),
    );
    for (const part of manifest.parts) {
      expect(createGeometry(part.id).getAttribute('position').count).toBeGreaterThan(8);
    }
  });

  it('stands on the floor and measures 420 x 360 x 520 mm', () => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const part of manifest.parts) {
      const geometry = createGeometry(part.id);
      geometry.computeBoundingBox();
      geometry.boundingBox!.min.toArray().forEach((value, i) => (min[i] = Math.min(min[i]!, value)));
      geometry.boundingBox!.max.toArray().forEach((value, i) => (max[i] = Math.max(max[i]!, value)));
    }
    expect(min[1]).toBeCloseTo(0, 4);
    expect((max[0]! - min[0]!) * 1000).toBeCloseTo(420, 1);
    expect((max[1]! - min[1]!) * 1000).toBeCloseTo(520, 1);
    expect((max[2]! - min[2]!) * 1000).toBeCloseTo(360, 1);
  });

  it('builds every part in exactly one step', () => {
    const inSteps = manifest.steps.flatMap((step) => step.partIds).sort();
    expect(inSteps).toEqual(manifest.parts.map((part) => part.id).sort());
  });
});

describe('loadAssembly', () => {
  it('falls back to the built-in model when the bundle is not there', async () => {
    const fetcher = vi.fn(async () => new Response('Not found', { status: 404 }));
    const assembly = await loadAssembly('/demos/nightstand/assembly.json', { fetcher });
    expect(assembly.source).toBe('built-in');
    expect(assembly.geometries.size).toBe(assembly.manifest.parts.length);
    expect(assembly.notice).toBe('Using built-in Scandinavian Nightstand preview.');
  });

  it('falls back when a dev server answers a missing file with its index page', async () => {
    const fetcher = vi.fn(async () => new Response('<!doctype html><html></html>'));
    const assembly = await loadAssembly('/demos/nightstand/assembly.json', { fetcher });
    expect(assembly.source).toBe('built-in');
    expect(assembly.notice).toBe('Using built-in Scandinavian Nightstand preview.');
  });

  it('falls back when one mesh is missing, and names it', async () => {
    const fetcher = vi.fn(async () => jsonResponse(copy()));
    const loadMesh = vi.fn(async (url: string) => {
      if (url.endsWith('top-panel.glb')) throw new Error('404');
      return fallbackNightstand.createGeometry('leg-fl');
    });
    const assembly = await loadAssembly('/demos/nightstand/assembly.json', { fetcher, loadMesh });
    expect(assembly.source).toBe('built-in');
    expect(assembly.notice).toMatch(/top-panel/);
  });

  it.each([
    '../secret.glb', 'parts/../../secret.glb', '..\\secret.glb', '%2e%2e/secret.glb', 'parts%2f..%2f..%2fsecret.glb', '.\t./secret.glb',
    '/etc/secret.glb', '\\secret.glb', '//evil.example/a.glb', 'http://evil.example/a.glb', ' HTTPS://evil.example/a.glb', 'file:///etc/secret.glb', 'C:\\secret.glb', 'data:,a',
  ])('refuses the mesh %j, and asks for none', async (file) => {
    const broken = copy();
    broken.parts[1].file = file;
    const loadMesh = vi.fn(async (_url: string) => fallbackNightstand.createGeometry('leg-fl'));
    const assembly = await loadAssembly('/demos/nightstand/assembly.json', { fetcher: async () => jsonResponse(broken), loadMesh });
    expect(assembly.source).toBe('built-in');
    expect(assembly.notice).toContain('parts[1].file must stay in the folder of the bundle');
    expect(loadMesh).not.toHaveBeenCalled();
  });

  it('uses the CAD meshes when the bundle is complete', async () => {
    const fetcher = vi.fn(async () => jsonResponse({ ...copy(), name: 'From ClassCAD' }));
    const loadMesh = vi.fn(async (_url: string) => fallbackNightstand.createGeometry('leg-fl'));
    const assembly = await loadAssembly('/demos/nightstand/assembly.json', { fetcher, loadMesh });
    expect(assembly.source).toBe('bundle');
    expect(assembly.manifest.name).toBe('From ClassCAD');
    expect(assembly.notice).toBeUndefined();
    expect(loadMesh.mock.calls.map(([url]) => url)).toContain('/demos/nightstand/parts/top-panel.glb');
  });
});

/** The laser box with something else in it. */
const changeBox = (edit: (manifest: any) => void) => {
  const manifest = structuredClone(laserBox.manifest) as any;
  edit(manifest);
  return () => parseManifest(manifest);
};

describe('hardware', () => {
  const magnet = (h: any) => h.hardware.find(({ kind }: any) => kind === 'magnet-8x3');
  const hinge = (h: any) => h.hardware.find(({ kind }: any) => kind === 'butt-hinge-40');

  it('is optional: an older manifest is still right', () => {
    const manifest = copy();
    delete manifest.hardware;
    expect(parseManifest(manifest).hardware).toBeUndefined();
  });

  it('is what the box has: two hinges on its lid and two magnets', () => {
    const { hardware, joints } = parseManifest(structuredClone(laserBox.manifest));
    expect(hardware!.map(({ kind }) => kind).sort()).toEqual(['butt-hinge-40', 'butt-hinge-40', 'magnet-8x3', 'magnet-8x3']);
    for (const one of hardware!.filter(({ kind }) => kind === 'butt-hinge-40')) {
      expect(one.jointId).toBe(joints[0]!.id);
      expect(one.positionM.slice(1)).toEqual([0.085, -0.07]);
    }
  });

  it('names the field that is wrong', () => {
    expect(changeBox((m) => (m.hardware = {}))).toThrow(/hardware must be a list/);
    expect(changeBox((m) => (magnet(m).kind = 'nail'))).toThrow(/hardware\[\d\]\.kind must be one of drawer-slide-300/);
    expect(changeBox((m) => delete magnet(m).name)).toThrow(/hardware\[\d\]\.name/);
    expect(changeBox((m) => (magnet(m).id = hinge(m).id))).toThrow(/hardware\[\d\]\.id must be unique/);
    expect(changeBox((m) => (magnet(m).positionM = [0, 1]))).toThrow(/hardware\[\d\]\.positionM must be three numbers/);
    expect(changeBox((m) => (magnet(m).rotationDeg = [0, 'x', 0]))).toThrow(/rotationDeg/);
    expect(changeBox((m) => (magnet(m).mirrorX = 1))).toThrow(/mirrorX must be true or false/);
    expect(changeBox((m) => (magnet(m).attachToPartId = 'ghost'))).toThrow(/attachToPartId.*ghost/);
    expect(changeBox((m) => (magnet(m).step = 99))).toThrow(/hardware\[\d\]\.step/);
    expect(changeBox((m) => (hinge(m).jointId = 'ghost'))).toThrow(/jointId.*ghost/);
    expect(changeBox((m) => (hinge(m).restDeg = '90'))).toThrow(/restDeg/);
  });

  it('refuses what cannot move as it says: a slide on a hinge, or a fixed leaf on the lid', () => {
    expect(changeBox((m) => (hinge(m).kind = 'drawer-slide-300'))).toThrow(/jointId must be a slider joint/);
    expect(changeBox((m) => (hinge(m).attachToPartId = 'lid'))).toThrow(/attachToPartId must be a part that the joint \"lid-hinge\" leaves in place/);
    // A cup hinge is in the door, and holds on to the box.
    expect(changeBox((m) => Object.assign(hinge(m), { kind: 'cup-hinge-35', attachToPartId: 'lid' }))).not.toThrow();
    expect(changeBox((m) => (hinge(m).kind = 'cup-hinge-35'))).toThrow(/attachToPartId must be a part that the joint \"lid-hinge\" moves/);
    expect(changeBox((m) => Object.assign(magnet(m), { attachToPartId: 'front', jointId: 'lid-hinge' }))).toThrow(/attachToPartId must be a part that the joint \"lid-hinge\" moves/);
  });
});

describe('a revolute joint', () => {
  const joint = (edit: (joint: any, manifest: any) => void) => changeBox((m) => edit(m.joints[0], m));

  it('is written in degrees, and read in radians by the rest of the app', () => {
    const [hinge] = joint((j, m) => {
      delete m.tryIt;
      for (const name of ['minM', 'maxM', 'defaultM']) delete j[name];
      Object.assign(j, { minDeg: -10, maxDeg: 90, defaultDeg: 45 });
    })().joints;
    expect([hinge!.minM, hinge!.maxM, hinge!.defaultM]).toEqual([-Math.PI / 18, Math.PI / 2, Math.PI / 4].map((value) => expect.closeTo(value, 9)));
  });

  it('may be written in radians, as before', () => {
    const [hinge] = joint((j, m) => {
      delete m.tryIt;
      for (const name of ['minDeg', 'maxDeg', 'defaultDeg']) delete j[name];
      Object.assign(j, { minM: 0, maxM: Math.PI / 2, defaultM: 0 });
    })().joints;
    expect(hinge).toMatchObject({ minDeg: 0, maxDeg: expect.closeTo(90, 9), defaultDeg: 0 });
  });

  it('starts closed when it does not say', () => {
    expect(joint((j) => (delete j.defaultDeg, delete j.defaultM))().joints[0]!.defaultM).toBe(0);
  });

  it('says what is wrong', () => {
    expect(joint((j) => delete j.pivotM)).toThrow(/joints\[0\]\.pivotM must be three numbers/);
    expect(joint((j) => (j.axis = [0, 0, 0]))).toThrow(/joints\[0\]\.axis/);
    expect(joint((j) => (j.maxDeg = 200, j.maxM = undefined))).toThrow(/maxDeg must be .*178/);
    expect(joint((j) => (j.maxDeg = -5, j.maxM = undefined))).toThrow(/maxDeg/);
    expect(joint((j) => (j.defaultDeg = 130, j.defaultM = undefined))).toThrow(/defaultDeg/);
    expect(joint((j) => (j.maxM = 0.24))).toThrow(/maxM must be the same angle as maxDeg/);
    expect(joint((j) => (delete j.maxDeg, delete j.maxM))).toThrow(/joints\[0\]\.maxDeg/);
  });

  it('has an id of its own: two hinges with the same one are refused', () => {
    expect(changeBox((m) => m.joints.push(structuredClone(m.joints[0])))).toThrow(/joints\[1\]\.id must be unique \("lid-hinge" is used twice\)/);
    expect(changeBox((m) => m.joints.push({ ...structuredClone(m.joints[0]), id: 'other-hinge' }))).not.toThrow();
  });

  it('leaves the slider as it was: in meters, without a pivot', () => {
    const manifest = copy();
    expect(parseManifest(manifest).joints).toEqual(manifest.joints);
  });

  it('is opened and closed by a scenario, as far as it says', () => {
    const open = (toDeg: unknown) => changeBox((m) => (m.tryIt.scenarios[0].actions = [{ atS: 0, kind: 'open-joint', jointId: 'lid-hinge', toDeg }]));
    expect(open(95)).not.toThrow();
    expect(open(undefined)).not.toThrow();
    expect(open(120)).toThrow(/actions\[0\]\.toDeg must be from 0 to 105/);
    expect(open('95')).toThrow(/toDeg/);
    const slider = copy();
    slider.tryIt.scenarios[0].actions = [{ atS: 0, kind: 'open-joint', jointId: 'drawer-slide', toDeg: 10 }];
    expect(() => parseManifest(slider)).toThrow(/toDeg must be left out/);
  });
});

describe('laser-cut', () => {
  const layout = (edit: (paths: any[], spec: any, manifest: any) => void) => changeBox((m) => edit(m.laserSpec.paths, m.laserSpec, m));

  it('needs its laserSpec, with every part that is not bought', () => {
    expect(changeBox((m) => delete m.laserSpec)).toThrow(/laserSpec must be an object/);
    expect(layout((paths) => paths.pop())).toThrow(/laserSpec\.paths must be a list with \"\w+\"/);
    expect(layout((paths) => (paths[1].partId = paths[0].partId))).toThrow(/paths\[1\]\.partId must be unique/);
    expect(layout((paths) => (paths[0].partId = 'ghost'))).toThrow(/ghost/);
  });

  it('needs a panel to cut, even when every part is bought', () => {
    expect(layout((_, spec) => (spec.paths = []))).toThrow(/laserSpec\.paths must be a list with at least one panel/);
    expect(layout((_, spec, m) => { spec.paths = []; for (const part of m.parts) part.group = 'hardware'; })).toThrow(/laserSpec\.paths must be a list with at least one panel/);
  });

  it('names the field that is wrong', () => {
    expect(layout((_, spec) => (spec.machine = 'chainsaw'))).toThrow(/laserSpec\.machine must be one of xtool-s1, glowforge/);
    expect(layout((_, spec) => (spec.bedMm = [400]))).toThrow(/laserSpec\.bedMm/);
    expect(layout((_, spec) => (spec.kerfMm = -1))).toThrow(/laserSpec\.kerfMm/);
    expect(layout((_, spec) => (spec.powerCutPct = 120))).toThrow(/laserSpec\.powerCutPct/);
    expect(layout((paths) => (paths[0].fingerJoints = [{ edge: 'front', count: 3, depthMm: 3 }]))).toThrow(/paths\[0\]\.fingerJoints\[0\]\.edge/);
    expect(layout((paths) => (paths[0].fingerJoints = [{ edge: 'top', count: 0, depthMm: 3 }]))).toThrow(/fingerJoints\[0\]\.count/);
    expect(layout((paths) => (paths[0].fingerJoints = [{ edge: 'top', count: 3, depthMm: 200 }]))).toThrow(/fingerJoints\[0\]\.depthMm/);
    expect(layout((paths) => (paths[0].engravings = [{ kind: 'photo', linesMm: [] }]))).toThrow(/engravings\[0\]\.kind/);
    expect(layout((paths) => (paths[0].engravings = [{ kind: 'lines', linesMm: [[[0, 0], [999, 0]]] }]))).toThrow(/engravings\[0\]\.linesMm\[0\] must be .*inside/);
    expect(layout((paths) => (paths[0].cutouts = [{ xMm: 0, yMm: 0, wMm: 0, hMm: 4 }]))).toThrow(/cutouts\[0\]\.wMm/);
  });

  it('refuses a panel off the bed, over another one, or of another size than its part', () => {
    expect(layout((paths) => (paths[0].xMm = 390))).toThrow(/paths\[0\] must be on the bed/);
    expect(layout((paths) => Object.assign(paths[1], { xMm: paths[0].xMm + 5, yMm: paths[0].yMm + 5 }))).toThrow(/paths\[1\] must be clear of \"\w+\"/);
    expect(layout((paths) => (paths[0].wMm -= 4))).toThrow(/paths\[0\] must be as large as \"\w+\"/);
  });

  it('leaves the other ways to make a model as they are', () => {
    expect(parseManifest(copy()).manufacturing).toBeUndefined();
    expect(() => parseManifest({ ...copy(), manufacturing: 'casting' })).toThrow(/one of woodwork, fdm-print, laser-cut/);
  });
});

it('the nightstand carries the same hardware in the bundle and in the built-in model, as its bill says', () => {
  const bundle = parseManifest(JSON.parse(readFileSync('public/demos/nightstand/assembly.json', 'utf8')));
  const count = (manifest: Manifest, kind: string) => manifest.hardware!.filter((one) => one.kind === kind).length;
  const qty = (manifest: Manifest, name: string) => manifest.bom.find((line) => line.name === name)!.qty;
  for (const manifest of [bundle, fallbackNightstand.manifest]) {
    expect(count(manifest, 'drawer-slide-300')).toBe(2);
    expect(count(manifest, 'dowel-8x40')).toBe(qty(manifest, 'Dowels'));
  }
  expect(count(bundle, 'wood-screw-4x40')).toBe(qty(bundle, 'Wood screws'));
  expect(bundle.hardware).toEqual(nightstandHardware(CLASSCAD_NIGHTSTAND));
});
