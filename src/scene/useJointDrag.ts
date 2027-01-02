/** The mouse or a finger on what a joint moves, in a 3D view that it also turns. */

import { useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { Raycaster, Vector2, type Object3D, type Vector3 } from 'three';
import type { Joint } from '../model/assemblySchema';
import { goHome, type CameraPose } from './cameraHome';
import { startJointDrag, type JointDrag } from './DirectJointDrag';

type Controls = Parameters<typeof goHome>[0] & { enabled: boolean };
type Held = { joint: Joint; frame: Object3D; pointerId: number; drag: JointDrag; /** The view when it was taken. */ view: CameraPose | null };
type Drag = {
  /** Where the joint is now, and what it moves in: the joint is described from there. Null when it cannot be taken. `at`: what was taken, in the world. */
  onTake: (joint: Joint, at: Vector3) => { value: number; frame: Object3D } | null;
  onDrag: (joint: Joint, value: number) => void;
  /** After a drag. `closed`: it was let go so near to its start that it closes by itself. */
  onLetGo: (joint: Joint, closed: boolean) => void;
  onDragging?: (dragging: boolean) => void;
};

/**
 * Takes what a joint moves with the mouse or a finger. The first pixels may still be a click, or the first finger of a
 * pinch: the view is only stopped once the hand really goes somewhere, and is put back where it was.
 */
export function useJointDrag({ onTake, onDrag, onLetGo, onDragging }: Drag) {
  const { gl, camera } = useThree();
  const controls = useThree((state) => state.controls) as unknown as Controls | null;
  const held = useRef<Held | null>(null);
  /** A drag also ends in a click, which is not one. */
  const wasDrag = useRef(false);
  const over = useRef(false);
  const asked = useRef({ onTake, onDrag, onLetGo, onDragging, controls });
  asked.current = { onTake, onDrag, onLetGo, onDragging, controls };
  const letGo = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      letGo.current?.();
      document.body.style.cursor = '';
    },
    [],
  );

  const cursor = () => void (document.body.style.cursor = held.current?.drag.dragging() ? 'grabbing' : over.current ? 'grab' : '');
  const rayAt = (x: number, y: number, frame: Object3D) => {
    const { left, top, width, height } = gl.domElement.getBoundingClientRect();
    const raycaster = new Raycaster();
    raycaster.setFromCamera(new Vector2(((x - left) / width) * 2 - 1, 1 - ((y - top) / height) * 2), camera);
    // The piece may lean, or have slid.
    return raycaster.ray.applyMatrix4(frame.matrixWorld.clone().invert());
  };

  const take = (joint: Joint) => (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    wasDrag.current = false;
    if (held.current || event.button !== 0) return;
    const { clientX: x, clientY: y, pointerId } = event.nativeEvent;
    const { controls: view } = asked.current;
    const taken = asked.current.onTake(joint, event.point);
    if (!taken) return;
    const { frame, value: from } = taken;
    held.current = {
      joint, frame, pointerId,
      drag: startJointDrag(joint, { value: from, point: frame.worldToLocal(event.point.clone()), ray: rayAt(x, y, frame), x, y }),
      view: view && { position: camera.position.clone(), target: view.target.clone() },
    };

    const move = (next: PointerEvent) => {
      const now = held.current;
      if (!now || next.pointerId !== now.pointerId) return;
      const before = now.drag.dragging();
      const value = now.drag.move(next.clientX, next.clientY, rayAt(next.clientX, next.clientY, now.frame));
      if (value === null) return;
      if (!before) {
        const { controls: turning, onDragging: say } = asked.current;
        if (turning) {
          turning.enabled = false;
          if (now.view) goHome(turning, now.view);
        }
        say?.(true);
        cursor();
      }
      asked.current.onDrag(now.joint, value);
    };
    const end = (keep: boolean) => {
      const now = held.current;
      stop();
      if (!now) return;
      try {
        gl.domElement.releasePointerCapture(now.pointerId);
      } catch {
        // The pointer has already gone.
      }
      if (!now.drag.dragging()) {
        // The hand trembles on a click: the view does not follow.
        const { controls: turned } = asked.current;
        if (turned && now.view) goHome(turned, now.view);
        return;
      }
      const { controls: turning, onDragging: say, onLetGo: letGoOf } = asked.current;
      wasDrag.current = true;
      if (turning) turning.enabled = true;
      say?.(false);
      const result = now.drag.release();
      letGoOf(now.joint, keep && result.kind === 'drag' && result.closed);
    };
    const up = (last: PointerEvent) => void (last.pointerId === held.current?.pointerId && end(last.type === 'pointerup'));
    /** Two fingers are for the view, as long as nothing has moved. */
    const second = (other: PointerEvent) => void (other.pointerId !== held.current?.pointerId && !held.current?.drag.dragging() && stop());
    // It bubbles up to here from the canvas, and from what is around it, where the controls of the view take the pointer.
    const listeners = { pointermove: move, pointerup: up, pointercancel: up, lostpointercapture: up, pointerdown: second };
    const stop = () => {
      held.current = null;
      letGo.current = null;
      for (const [name, listener] of Object.entries(listeners)) window.removeEventListener(name, listener as EventListener);
      cursor();
    };
    letGo.current = () => end(false);
    for (const [name, listener] of Object.entries(listeners)) window.addEventListener(name, listener as EventListener);
    try {
      // So that it goes on outside of the view, and over the panel.
      gl.domElement.setPointerCapture(pointerId);
    } catch {
      // The pointer has already gone.
    }
  };

  const hover = (on: boolean) => (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    over.current = on;
    cursor();
  };
  return { take, wasDrag, hoverIn: hover(true), hoverOut: hover(false) };
}
