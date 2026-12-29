import { BuerliGeometry, useDrawing } from '@classcad/react';

/** The geometry of a connected ClassCAD session, as the engine sends it (millimeters, Z up). */
export default function LiveScene({ drawingId }: { drawingId: string | number }) {
  const bounds = useDrawing(drawingId, (drawing) => drawing.geometry.bounds);
  const center = bounds?.center;
  return (
    <group scale={0.001} rotation={[-Math.PI / 2, 0, 0]}>
      <group position={center ? [-center.x, -center.y, -bounds.min.z] : [0, 0, 0]}>
        <BuerliGeometry drawingId={drawingId} />
      </group>
    </group>
  );
}
