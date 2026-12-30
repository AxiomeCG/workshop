/**
 * Shadows as soft as those of a large lamp, for the point lights of the 3D view. Three.js blurs a shadow with five looks at
 * it, all at the same distance from the light: a wide blur then has a grain, and a table gets a shadow from itself.
 */

import { ShaderChunk } from 'three';

/** Walls that shine are a large lamp: its shadows are blurred this much, in radians. Few texels are enough for that, and have no grain. */
export const SOFT = 0.3;
export const SOFT_MAP = 64;

/** From this blur on, in radians, five looks are not enough. */
const WIDE = 0.05;
const LOOKS = 32;

const CHANGES: [from: string, to: string][] = [
  ['vec3 bd3D = normalize( lightToPosition );', `vec3 bd3D = normalize( lightToPosition );
		vec3 surface = normalize( cross( dFdx( lightToPosition ), dFdy( lightToPosition ) ) );
		float facing = dot( surface, bd3D );
		bool wide = shadowRadius / shadowMapSize.x > ${WIDE};
		int looks = wide ? ${LOOKS} : 5;`],
  ['for ( int i = 0; i < 5; i ++ ) {', 'for ( int i = 0; i < looks; i ++ ) {'],
  ['vogelDiskSample( i, 5, phi )', 'vogelDiskSample( i, looks, phi )'],
  // Where each look meets the surface, and one that goes over it looks far behind. The texels of a wide blur are large: the
  // steeper the surface is to the light, the nearer they are looked at.
  ['float dp = depthA + depthB / max(', `float onto = dot( surface, direction );
				float nearer = wide && facing != 0.0 ? clamp( onto / facing, 0.3, 3.0 ) * ( 1.0 + 3.0 / ( shadowMapSize.x * max( abs( onto ), 0.1 ) ) ) : 1.0;
				float dp = depthA + depthB * nearer / max(`],
  ['shadow *= 0.2;', 'shadow /= float( looks );'],
];

/** The shader of the shadows with these changes. */
export function soften(chunk: string): string {
  const start = chunk.indexOf('float getPointShadow( samplerCubeShadow');
  if (start < 0) return chunk;
  return chunk.slice(0, start) + CHANGES.reduce((code, [from, to]) => code.replace(from, to), chunk.slice(start));
}

ShaderChunk.shadowmap_pars_fragment = soften(ShaderChunk.shadowmap_pars_fragment);
