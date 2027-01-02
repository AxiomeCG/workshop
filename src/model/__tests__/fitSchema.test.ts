// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { crystalHolder } from '../../demos/crystalHolder';
import { workshopStool } from '../../demos/workshopStool';
import { parseManifest } from '../assemblySchema';
import { FIT_KINDS } from '../fitSchema';

const FIT = { id: 'tube-in-case', partIds: ['tube', 'case'], kind: 'free' };
const SPACE = { name: 'Desk drawer', sizeMm: { width: 300, depth: 400, height: 110 } };
const model = (change: object) => parseManifest({ ...structuredClone(crystalHolder.manifest), ...change });

describe('fits and space', () => {
  it('may be left out, and are read as they are', () => {
    expect(model({ fits: undefined, space: undefined })).toMatchObject({ id: 'crystal-holder' });
    const fits = [FIT, { ...FIT, id: 'foot', kind: 'touch', atM: [0, 0.022, 0] }];
    expect(model({ fits, space: SPACE })).toMatchObject({ fits, space: SPACE });
  });

  it.each([
    ['fits must be a list', { fits: {} }],
    ['fits[0].id must be a text', { fits: [{ ...FIT, id: '' }] }],
    ['fits[1].id must be unique', { fits: [FIT, FIT] }],
    ['fits[0].partIds must be two different parts', { fits: [{ ...FIT, partIds: ['case'] }] }],
    ['fits[0].partIds must be two different parts', { fits: [{ ...FIT, partIds: ['case', 'case'] }] }],
    ['fits[0].partIds[1] must be a known part ("lid" is not)', { fits: [{ ...FIT, partIds: ['case', 'lid'] }] }],
    ['fits[0].kind must be one of press, snug, slide, free, touch', { fits: [{ ...FIT, kind: 'tight' }] }],
    ['fits[0].atM must be three numbers', { fits: [{ ...FIT, atM: [0, 1] }] }],
    ['fits[0].printedInPlace must be true or false', { fits: [{ ...FIT, printedInPlace: 'yes' }] }],
    ['fits[0].printedInPlace must be left out: one of these parts is bought', { fits: [{ ...FIT, printedInPlace: true }] }],
    ['space.name must be a text', { space: { ...SPACE, name: ' ' } }],
    ['space.sizeMm.height must be a number above 0', { space: { ...SPACE, sizeMm: { width: 1, depth: 1, height: 0 } } }],
  ])('says what is wrong: %s', (problem, change) => {
    expect(() => model(change)).toThrow(problem);
  });

  it('go with what is printed', () => {
    const stool = structuredClone(workshopStool.manifest);
    const pair = stool.parts.slice(0, 2).map(({ id }) => id);
    expect(() => parseManifest({ ...stool, fits: [{ ...FIT, partIds: pair }] })).toThrow('fits must be left out');
    expect(() => parseManifest({ ...stool, space: SPACE })).toThrow('space must be left out');
  });

  it('are in the schema, with the same kinds', () => {
    const { properties } = JSON.parse(readFileSync('spec/assembly-schema.json', 'utf8'));
    expect(properties.fits.items.properties.kind.enum).toEqual([...FIT_KINDS]);
    expect(properties.fits.items.required).toEqual(['id', 'partIds', 'kind']);
    expect(properties.space.required).toEqual(['name', 'sizeMm']);
  });
});
