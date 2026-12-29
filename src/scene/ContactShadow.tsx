import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import {
  DoubleSide,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  WebGLRenderTarget,
  type Group,
  type OrthographicCamera as Camera,
} from 'three';
import { HorizontalBlurShader } from 'three/examples/jsm/shaders/HorizontalBlurShader.js';
import { VerticalBlurShader } from 'three/examples/jsm/shaders/VerticalBlurShader.js';

/**
 * How far below the shadow the camera still sees: what rests on a surface sinks into it by a fraction of a
 * millimeter. The surface itself faces away from the camera, so it is not drawn.
 */
const SINK_M = 0.0015;
/** The blur shaders of three read 4 texels on each side. */
const BLUR_TAPS = 4;

type Props = {
  position: [number, number, number];
  width: number;
  depth: number;
  /** Height above which something casts no shadow any more. */
  farM: number;
  /** How far the shadow spreads around what casts it. */
  blurM: number;
  opacity: number;
  resolution?: number;
};

/**
 * The dark line where things meet a surface, drawn from below. `ContactShadows` of drei does the same, but blurs with
 * a plane at the origin of the world, which its own camera only sees while the shadow is not above it. This one works
 * at any height, and moves with its parent.
 */
export function ContactShadow({ position, width, depth, farM, blurM, opacity, resolution = 512 }: Props) {
  const { gl, scene } = useThree();
  const group = useRef<Group>(null);
  const camera = useRef<Camera>(null);

  const passes = useMemo(() => {
    const targets = [0, 1].map(() => new WebGLRenderTarget(resolution, resolution)) as [WebGLRenderTarget, WebGLRenderTarget];
    const near = new ShaderMaterial({
      vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0 - gl_FragCoord.z); }',
    });
    const across = new ShaderMaterial({ ...HorizontalBlurShader, depthTest: false });
    const along = new ShaderMaterial({ ...VerticalBlurShader, depthTest: false });
    // `new ShaderMaterial` keeps the uniforms it is given: two shadows would share theirs.
    across.uniforms = { tDiffuse: { value: targets[0].texture }, h: { value: 0 } };
    along.uniforms = { tDiffuse: { value: targets[1].texture }, v: { value: 0 } };
    const quad = new Mesh(new PlaneGeometry(2, 2));
    return { targets, near, across, along, quad, quadCamera: new OrthographicCamera(-1, 1, 1, -1, -1, 1) };
  }, [resolution]);

  useEffect(
    () => () => {
      for (const target of passes.targets) target.dispose();
      for (const material of [passes.near, passes.across, passes.along]) material.dispose();
      passes.quad.geometry.dispose();
    },
    [passes],
  );

  useFrame(() => {
    if (!group.current || !camera.current) return;
    const { targets, near, across, along, quad, quadCamera } = passes;
    const { background, overrideMaterial } = scene;
    group.current.visible = false;
    scene.background = null;
    scene.overrideMaterial = near;
    gl.setRenderTarget(targets[0]);
    gl.render(scene, camera.current);
    scene.background = background;
    scene.overrideMaterial = overrideMaterial;
    group.current.visible = true;

    for (const share of [1, 0.4]) {
      across.uniforms.h!.value = (blurM * share) / (BLUR_TAPS * width);
      along.uniforms.v!.value = (blurM * share) / (BLUR_TAPS * depth);
      quad.material = across;
      gl.setRenderTarget(targets[1]);
      gl.render(quad, quadCamera);
      quad.material = along;
      gl.setRenderTarget(targets[0]);
      gl.render(quad, quadCamera);
    }
    gl.setRenderTarget(null);
  });

  return (
    <group ref={group} position={position}>
      {/* The picture is taken from below, so it is mirrored back. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} scale={[1, -1, 1]} raycast={() => null}>
        <planeGeometry args={[width, depth]} />
        <meshBasicMaterial map={passes.targets[0].texture} side={DoubleSide} transparent opacity={opacity} depthWrite={false} />
      </mesh>
      <orthographicCamera
        ref={camera}
        rotation={[Math.PI / 2, 0, 0]}
        args={[-width / 2, width / 2, depth / 2, -depth / 2, -SINK_M, farM]}
      />
    </group>
  );
}
