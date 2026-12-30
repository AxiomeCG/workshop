// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { ShaderChunk } from 'three';
import { expect, it } from 'vitest';
import { soften } from '../softShadows';

/** As three.js has it: importing `softShadows` has changed the one in memory. */
const source = readFileSync('node_modules/three/src/renderers/shaders/ShaderChunk/shadowmap_pars_fragment.glsl.js', 'utf8');

it('finds all that it changes in the shader of this version of three.js', () => {
  const soft = soften(source);
  for (const line of ['int looks = wide ? 32 : 5;', 'for ( int i = 0; i < looks; i ++ ) {', 'vogelDiskSample( i, looks, phi )', 'depthA + depthB * nearer / max(', 'shadow /= float( looks );']) {
    expect(soft.split(line), line).toHaveLength(2);
  }
  // The shadows of the studio, which come before, stay as they are.
  const end = source.indexOf('float getPointShadow(');
  expect(end).toBeGreaterThan(0);
  expect(soft.slice(0, end)).toBe(source.slice(0, end));
});

it('is in the shaders that three.js makes from now on, once', () => {
  expect(ShaderChunk.shadowmap_pars_fragment.split('int looks')).toHaveLength(2);
});

it('leaves a shader it does not know alone', () => {
  expect(soften('void main() {}')).toBe('void main() {}');
});
