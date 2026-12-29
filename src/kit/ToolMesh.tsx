import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type Ref, type RefObject } from 'react';
import type { Group } from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { fitKitTool, KIT_TOOL_IDS } from './kitTools';
import { useKitModel } from './useKit';
import { createTool, type ToolId, type ToolOptions } from './workshopTools';

type Props = ToolOptions & {
  id: ToolId;
  /** Moved by the scene: its origin is where the tool touches the wood, +Y goes out of the wood. */
  ref?: Ref<Group>;
  /** Whether what turns is turning. Read on every frame, so that a scene can switch it without a render. */
  running?: RefObject<boolean>;
  /** Seconds of the scene: what turns stands still when they do. */
  clock?: RefObject<number>;
  /** How far a saw on an arm is lifted, from 0 (at the end of its cut) to 1. */
  lift?: RefObject<number>;
};

/** Fast enough to read as turning, slow enough not to flicker at 60 frames per second. */
const RADIANS_PER_S = 23;
const LONGEST_FRAME_S = 0.05;
const LIFTED_RADIANS = 0.42;
/** Of the blade of a jigsaw. */
const STROKE_M = 0.02;

export function ToolMesh({ id, diameterMm, depthMm, spanMm, ref, running, clock, lift }: Props) {
  // The file of the kit takes the place of the tool drawn here as soon as it is there.
  const file = useKitModel(KIT_TOOL_IDS.includes(id) ? id : null);
  const tool = useMemo(() => {
    const options = { diameterMm, depthMm, spanMm };
    return (file && fitKitTool(id, { ...file, scene: clone(file.scene) }, options)) ?? createTool(id, options);
  }, [file, id, diameterMm, depthMm, spanMm]);
  useEffect(() => () => tool.dispose(), [tool]);
  const lastS = useRef(0);
  useFrame(() => {
    const nowS = clock?.current ?? 0;
    const delta = Math.max(0, nowS - lastS.current);
    lastS.current = nowS;
    if (tool.arm) tool.arm.rotation.z = (lift?.current ?? 0) * LIFTED_RADIANS;
    if (!running?.current) return;
    if (tool.spin) tool.spin.object.rotation[tool.spin.axis] -= RADIANS_PER_S * Math.min(delta, LONGEST_FRAME_S);
    if (tool.stroke) tool.stroke.position.y = (STROKE_M / 2) * (1 - Math.cos(nowS * RADIANS_PER_S));
  });
  return (
    <group ref={ref}>
      <primitive object={tool.group} />
    </group>
  );
}
