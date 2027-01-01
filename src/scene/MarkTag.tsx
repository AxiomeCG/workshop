/** The name of a place on a part: below its point, or over it, and never cut by the edge of the view. */

import { Html } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { Vector3 } from 'three';
import { useHtmlPortal } from './ToolAtWork';

const MARGIN_PX = 8;
/** From the point to the label, as in the styles. */
const LINE_PX = 24;

/** How far a label of this width goes aside to stay in the view, and whether it goes over its point. Its line still meets it. */
export function roomFor([x, y]: [number, number], [wide, high]: [number, number], view: { width: number; height: number }): { asidePx: number; over: boolean } {
  const isOut = x < 0 || x > view.width || y < 0 || y > view.height;
  if (isOut) return { asidePx: 0, over: false };
  const [left, right] = [Math.max(0, MARGIN_PX - (x - wide / 2)), Math.max(0, x + wide / 2 + MARGIN_PX - view.width)];
  const most = Math.max(0, wide / 2 - 4);
  return { asidePx: Math.min(left, most) - Math.min(right, most), over: y + LINE_PX + high + MARGIN_PX > view.height };
}

const at = new Vector3();

export function MarkTag({ title }: { title: string }) {
  const portal = useHtmlPortal();
  const face = useRef<HTMLDivElement>(null);
  const invalidate = useThree((state) => state.invalidate);
  return (
    <Html
      portal={portal}
      zIndexRange={[9, 0]}
      style={{ pointerEvents: 'none' }}
      calculatePosition={(object, camera, size) => {
        at.setFromMatrixPosition(object.matrixWorld).project(camera);
        const point: [number, number] = [((at.x + 1) * size.width) / 2, ((1 - at.y) * size.height) / 2];
        if (face.current) {
          const { asidePx, over } = roomFor(point, [face.current.offsetWidth, face.current.offsetHeight], size);
          face.current.style.setProperty('--aside', `${asidePx}px`);
          face.current.classList.toggle('over', over);
        }
        return point;
      }}
    >
      <Face title={title} face={face} onSized={invalidate} />
    </Html>
  );
}

/** It lives in a React root of its own: it asks for the frame that places it. */
function Face({ title, face, onSized }: { title: string; face: RefObject<HTMLDivElement | null>; onSized: () => void }) {
  useLayoutEffect(() => onSized(), [title, onSized]);
  return (
    <div className="stage-tag mark" ref={face}>
      <strong>{title}</strong>
    </div>
  );
}
