import { Html } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Box3, Vector3, type Camera, type Group, type Object3D } from 'three';
import { layoutPins, type Box, type PinBox } from './pinLayout';
import { useHtmlPortal } from './ToolAtWork';

type Pinned = { anchor: Group; root: { current: HTMLDivElement | null }; prefer: PinBox['prefer'] };
export type PinBoard = Map<string, Pinned>;
export const usePinBoard = (): PinBoard => useState<PinBoard>(() => new Map())[0];

type PinProps = {
  board: PinBoard;
  id: string;
  position: [number, number, number];
  prefer: PinBox['prefer'];
  icon: ReactNode;
  label: string;
  onPress: () => void;
};

/** An action fixed to a point of the model: it follows the group it is in. */
export function Pin({ board, id, position, prefer, icon, label, onPress }: PinProps) {
  const invalidate = useThree((state) => state.invalidate);
  const anchor = useRef<Group>(null);
  const root = useRef<HTMLDivElement>(null);
  const portal = useHtmlPortal();
  useEffect(() => {
    board.set(id, { anchor: anchor.current!, root, prefer });
    invalidate();
    return () => void board.delete(id);
  }, [board, id, prefer, invalidate]);
  return (
    <group ref={anchor} name={`pin-${id}`} position={position}>
      <Html ref={root} portal={portal} className="pin" zIndexRange={[9, 0]}>
        <PinFace icon={icon} label={label} onPress={onPress} onSized={invalidate} />
      </Html>
    </group>
  );
}

/** What is drawn. It lives in a React root of its own, and so asks for the frame that places it once it has a size. */
function PinFace({ icon, label, onPress, onSized }: Pick<PinProps, 'icon' | 'label' | 'onPress'> & { onSized: () => void }) {
  useLayoutEffect(() => onSized(), [label, onSized]);
  return (
    <>
      <span className="pin-line" aria-hidden="true" />
      <span className="pin-dot" aria-hidden="true" />
      <button type="button" onClick={onPress}>
        <span className="pin-pill">
          {icon}
          {label}
        </span>
      </button>
    </>
  );
}

/** What the pills must not cover, by their class. */
const OVER_THE_VIEW = '.source, .reset-view, .dock, .hud-tilt, .hud-load';
const MARGIN = 8;

/** The box around an object, in pixels. */
function onScreen(object: Object3D, camera: Camera, size: { width: number; height: number }): Box {
  const { min, max } = new Box3().setFromObject(object);
  const corners = Array.from({ length: 8 }, (_, i) => new Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).project(camera));
  const xs = corners.map(({ x }) => ((x + 1) / 2) * size.width);
  const ys = corners.map(({ y }) => ((1 - y) / 2) * size.height);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Places the pills around their anchors. Goes after what moves in the scene, so that they are never late. */
export function PinLayout({ board, avoid }: { board: PinBoard; /** The name of an object the pills stay beside. */ avoid?: string }) {
  useFrame(({ camera, size, gl, scene }) => {
    const shown: (Pinned & { button: HTMLButtonElement; pin: PinBox })[] = [];
    for (const pinned of board.values()) {
      const button = pinned.root.current?.querySelector('button');
      if (!button) continue;
      const point = pinned.anchor.getWorldPosition(new Vector3()).project(camera);
      const seen = point.z < 1 && Math.abs(point.x) < 1 && Math.abs(point.y) < 1;
      pinned.root.current!.style.visibility = seen && button.offsetWidth > 0 ? 'visible' : 'hidden';
      if (!seen) continue;
      const pin = {
        x: ((point.x + 1) / 2) * size.width,
        y: ((1 - point.y) / 2) * size.height,
        width: button.offsetWidth,
        height: button.offsetHeight,
        prefer: pinned.prefer,
      };
      shown.push({ ...pinned, button, pin });
    }
    if (shown.length === 0) return;

    const view = gl.domElement.getBoundingClientRect();
    const obstacles = [...document.querySelectorAll(OVER_THE_VIEW)].map((element): Box => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x: x - view.x, y: y - view.y, width, height };
    });
    const hidden = avoid && scene.getObjectByName(avoid);
    if (hidden) obstacles.push(onScreen(hidden, camera, size));
    const area = { x: MARGIN, y: MARGIN, width: size.width - 2 * MARGIN, height: size.height - 2 * MARGIN };
    layoutPins(shown.map(({ pin }) => pin), area, obstacles).forEach((box, i) => {
      const { root, button, pin } = shown[i]!;
      button.style.transform = `translate(${box.x - pin.x}px, ${box.y - pin.y}px)`;
      // The line goes to the nearest edge of the pill, which is smaller than what a finger can touch.
      const pill = button.firstElementChild as HTMLElement;
      const inset = (box.height - pill.offsetHeight) / 2;
      const dx = Math.min(Math.max(pin.x, box.x), box.x + box.width) - pin.x;
      const dy = Math.min(Math.max(pin.y, box.y + inset), box.y + box.height - inset) - pin.y;
      const line = root.current!.querySelector<HTMLElement>('.pin-line')!;
      line.style.width = `${Math.hypot(dx, dy)}px`;
      line.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
    });
  });
  return null;
}
