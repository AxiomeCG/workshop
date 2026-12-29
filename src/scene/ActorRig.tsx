/** The dummy or the hand that uses the piece: at its anchor, playing the clip it is asked for. It is scenery, nothing hits it. */

import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { AnimationMixer, Box3, LoopOnce, LoopRepeat, Matrix4, Quaternion, Vector3, type AnimationAction, type AnimationClip, type Group } from 'three';
import { freeSkeletons } from '../kit/kitAssets';
import { createActor } from '../kit/proceduralActors';
import { handOnLid, sidePinch } from '../kit/sidePinch';
import { useKitModel } from '../kit/useKit';
import type { ActorClip, Joint, TryActor } from '../model/assemblySchema';
import { REDUCED_MOTION } from './BuildScene';

const FADE_S = 0.3;
/** A clip that loops stops after this long, at the end of a turn: a still scene costs no battery. */
const LOOPS_S = 12;
const STEP_S = 1 / 60;
const LONGEST_FRAME_S = 0.25;
/** An open hand waits this far from what it holds the rest of the time. */
const STEP_BACK_M = 0.075;
const STEP_BACK_RATE = 7;

/** Done once, also when the file ends as it begins: a scenario has one shove, and nobody sits down again and again. */
const ONCE: readonly string[] = ['Push', 'Sit'] satisfies ActorClip[];

/** Ends as it begins. */
const isLoop = ({ name, tracks }: AnimationClip): boolean =>
  !ONCE.includes(name) &&
  tracks.every(({ values }, i) => {
    const size = tracks[i]!.getValueSize();
    return Array.from({ length: size }, (_, k) => Math.abs(values[k]! - values[values.length - size + k]!)).every((gap) => gap < 1e-3);
  });

type Props = {
  actor: TryActor;
  /** What it does now. */
  clip: ActorClip;
};

export function ActorRig({ actor, clip }: Props) {
  const { assetId, anchorM, scale = 1, rotationYDeg = 0 } = actor;
  const invalidate = useThree((state) => state.invalidate);
  const file = useKitModel(assetId);
  const rig = useMemo(() => {
    // The library frees what comes from a file, except for the bones of this copy.
    const made = file ? { scene: file.scene, clips: [...sidePinch(file.scene, 'file'), ...file.clips], dispose: () => freeSkeletons(file.scene) } : createActor(assetId);
    made.scene.traverse((node) => {
      node.castShadow = true;
      node.receiveShadow = true;
      node.raycast = () => {};
    });
    return { ...made, mixer: new AnimationMixer(made.scene) };
  }, [file, assetId]);
  useEffect(
    () => () => {
      rig.mixer.stopAllAction();
      rig.mixer.uncacheRoot(rig.scene);
      rig.dispose();
    },
    [rig],
  );

  const root = useRef<Group>(null);
  const playing = useRef<{ mixer: AnimationMixer; action: AnimationAction } | null>(null);
  /** Seconds of movement still to draw. */
  const left = useRef(0);
  const resting = useRef(true);
  const back = assetId === 'workshop-hand' && clip === 'Open' ? STEP_BACK_M * scale : 0;
  const away = useRef(back);

  useEffect(() => {
    const found = rig.clips.find(({ name }) => name === clip);
    if (!found) return;
    const action = rig.mixer.clipAction(found);
    const loop = isLoop(found);
    action.reset().setLoop(loop ? LoopRepeat : LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = true;
    const before = playing.current?.mixer === rig.mixer ? playing.current.action : null;
    if (before && before !== action) {
      before.fadeOut(FADE_S);
      action.fadeIn(FADE_S);
    }
    action.play();
    playing.current = { mixer: rig.mixer, action };
    left.current = loop ? Math.ceil(LOOPS_S / found.duration) * found.duration : Math.max(found.duration, FADE_S) + STEP_S;
    if (window.matchMedia(REDUCED_MOTION).matches) {
      // The end of the movement, without it.
      rig.mixer.update(left.current);
      left.current = STEP_S;
      away.current = back;
    }
    invalidate();
  }, [rig, clip, back, invalidate]);

  useFrame((_, deltaS) => {
    if (left.current <= 0 && Math.abs(away.current - back) < 1e-4) {
      resting.current = true;
      return;
    }
    // Frames are drawn on demand: after a rest, the time since the last one is the rest.
    const wanted = resting.current ? STEP_S : Math.min(deltaS, LONGEST_FRAME_S);
    const delta = left.current > 0 ? Math.min(wanted, left.current) : 0;
    resting.current = false;
    if (delta > 0) rig.mixer.update(delta);
    left.current -= delta;
    away.current += (back - away.current) * (1 - Math.exp(-wanted * STEP_BACK_RATE));
    root.current?.position.set(0, 0, -away.current);
    invalidate();
    // Before the pins, as the rest of the scene.
  }, -1);

  return (
    <group name="actor" position={anchorM} rotation={[0, (rotationYDeg * Math.PI) / 180, 0]}>
      <group ref={root} position={[0, 0, -away.current]}>
        <primitive object={rig.scene} scale={scale} />
      </group>
    </group>
  );
}

/** On a lid, a hand that holds its tab stays upright: it goes along with the tab, and does not turn over with the lid. */
export function OnLid({
  actor,
  clip,
  joint,
  values,
  children,
}: {
  actor: TryActor;
  clip?: ActorClip;
  joint: Joint;
  values: RefObject<Record<string, number>>;
  children: ReactNode;
}) {
  const group = useRef<Group>(null);
  const activeActor = clip && clip !== actor.clip ? { ...actor, clip } : actor;
  useFrame(() => {
    group.current?.matrix.copy(handOnLid(activeActor, joint, values.current[joint.id] ?? 0));
    // After the physics, before the pins.
  }, -0.5);
  return (
    <group ref={group} matrixAutoUpdate={false}>
      {children}
    </group>
  );
}

/** The room an actor takes around its anchor, turned to +Z: half the width, behind, in front, up and down. */
const ROOM: Record<TryActor['assetId'], { side: number; behind: number; front: number; up: number; down: number }> = {
  'workshop-dummy': { side: 0.36, behind: 0.2, front: 0.3, up: 1.75, down: 0 },
  'workshop-hand': { side: 0.07, behind: 0.2, front: 0.19, up: 0.05, down: 0.06 },
};
/** On one knee, or on a chair. */
const LOW = { behind: 0.6, front: 0.6 };

/** What the camera has to show of an actor. */
export function actorBounds({ assetId, clip, anchorM, scale = 1, rotationYDeg = 0 }: TryActor): Box3 {
  const { side, behind, front, up, down } = { ...ROOM[assetId], ...(assetId === 'workshop-dummy' && (clip === 'Push' || clip === 'Sit') && LOW) };
  return new Box3(new Vector3(-side, -down, -behind), new Vector3(side, up, front)).applyMatrix4(
    new Matrix4().compose(new Vector3(...anchorM), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (rotationYDeg * Math.PI) / 180), new Vector3(scale, scale, scale)),
  );
}
