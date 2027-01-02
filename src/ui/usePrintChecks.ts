/** The checks of a printed model: read a little at a time, for the panel to list and for the 3D view to show. */

import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import type { PrinterId, PrintSpec } from '../model/assemblySchema';
import { downloadFile } from '../model/download';
import type { PrintPlan } from '../model/printPlates';
import { PRINTERS } from '../model/printing';
import { geometryToStl } from '../model/stlExport';
import { inSlices } from '../model/wallReading';
import { COUPON_FILE, couponGeometry } from '../print/coupon';
import { TITLES, type Notice } from '../print/notices';
import { kindOf } from '../print/partChecks';
import { judgePrint, readPrint, type PrintModel, type PrintReading, type PrintReport } from '../print/printability';
import { errorsOf, type Measures } from '../print/profile';
import { requestOf } from '../print/request';
import { cutTestPieces, describePiece, PIECE_MM, type PieceOfPart, type Place } from '../print/testPiece';
import type { PrintShows } from '../scene/PrintScene';
import { loadMeasured, profileOf, saveMeasured } from './savedMeasures';

/** What a test piece is cut out of: the middle of the cube, and the parts that it goes through. */
export type Spot = Pick<Place, 'atMm'> & { partIds: string[]; fitId?: string };

export type PrintChecks = {
  /** Null while the meshes are read, and when that `failed`. */
  report: PrintReport | null;
  failed: boolean;
  /** The one that is open. */
  shown: Notice | null;
  onShow: (notice: Notice | null) => void;
  /** Goes to where the parts lie, and can be touched. */
  toPlate: (number: number) => void;
  isOnPlate: (notice: Notice) => boolean;
  requestFor: (notices: Notice[]) => string;
  nameOf: (partId: string) => string;
  /** What the file says of the print. */
  spec: PrintSpec;
  /** A printer with one plastic: what was measured of it. */
  profile: { id: string; name: string; measures: Measures; onMeasure: (which: keyof Measures, mm: number | undefined) => void; onCoupon: () => void };
  spot: Spot | null;
  onSpot: (spot: Spot | null) => void;
  sizeMm: number;
  onSize: (mm: number) => void;
  /** Undefined while they are cut, null when that failed. */
  pieces: { partId: string; says: string; refused: boolean; notices: Notice[] }[] | null | undefined;
  onDownloadPieces: () => void;
};

const NONE: Measures = {};
/** The slider moves on before a cube is cut. */
const CUT_AFTER_MS = 150;
const isStl = { type: 'model/stl' };
/** A notice is made again when what was measured changes, and is still the same one. */
const keyOf = ({ code, partIds, atMm }: Notice) => [code, ...partIds, ...(atMm ?? [])].join(' ');

/** Undefined for a model that is not printed. The meshes are read once it is `open`; `toPlate` shows one of the plates. */
export function usePrintChecks(
  { manifest: drawn, geometries }: PrintModel, plan: PrintPlan | undefined, printer: PrinterId, open: boolean, toPlate: (number: number) => void,
): { panel: PrintChecks; scene: PrintShows } | undefined {
  const model = useMemo(() => ({ geometries, manifest: { ...drawn, printSpec: drawn.printSpec && { ...drawn.printSpec, printer } } }), [drawn, geometries, printer]);
  const [read, setRead] = useState<{ plan: PrintPlan; reading: PrintReading | null } | null>(null);
  const isRead = read !== null && read.plan === plan;
  useEffect(() => {
    if (!plan || !open || isRead) return;
    let gone = false;
    const end = (reading: PrintReading | null) => {
      if (!gone) setRead({ plan, reading });
    };
    inSlices(readPrint(model, plan), () => gone).then(end, () => end(null));
    return () => void (gone = true);
  }, [model, plan, open, isRead]);

  const filament = drawn.printSpec?.filament ?? '';
  const [measured, setMeasured] = useState(loadMeasured);
  const profileId = profileOf(printer, filament);
  const measures = measured[profileId] ?? NONE;
  // Every triangle is looked at again, and very fine meshes have many: what is typed shows first.
  const judged = useDeferredValue(measures);
  const report = useMemo(() => (isRead && read.reading ? judgePrint(read.reading, errorsOf(judged)) : null), [isRead, read, judged]);

  const [openKey, setOpenKey] = useState<string | null>(null);
  const shown = report?.notices.find((notice) => keyOf(notice) === openKey) ?? null;
  const marked = useMemo(() => (shown && shown.marks.length > 0 ? { title: TITLES[shown.code], marks: shown.marks } : null), [shown]);
  const plateOf = ({ marks }: Notice) => marks.map(({ partId }) => plan?.plates.find(({ parts }) => parts.some(({ part }) => part.id === partId))).find((plate) => plate !== undefined);

  const lying = useMemo(() => (plan ? [...plan.plates.flatMap(({ parts }) => parts), ...plan.left] : []), [plan]);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [sizeMm, setSizeMm] = useState<number>(PIECE_MM.usual);
  const cube = useMemo(() => spot && { ...spot, sizeMm }, [spot, sizeMm]);
  const [cut, setCut] = useState<{ of: typeof cube; plan: PrintPlan; pieces: PieceOfPart[] | null } | null>(null);
  useEffect(() => {
    if (!cube || !plan) return;
    let gone = false;
    const end = (pieces: PieceOfPart[] | null) => {
      if (!gone) setCut({ of: cube, plan, pieces });
    };
    const timer = setTimeout(() => void inSlices(cutTestPieces(model, lying, cube), () => gone).then(end, () => end(null)), CUT_AFTER_MS);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [cube, plan, model, lying]);
  const pieces = cut && cut.of === cube && cut.plan === plan ? cut.pieces : undefined;

  if (!plan) return undefined;
  const choose = (next: Spot | null) => {
    // What is bought is not cut.
    const partIds = next?.partIds.filter((id) => lying.some(({ part }) => part.id === id)) ?? [];
    setSpot(next && { ...next, partIds });
    const plate = plan.plates.find(({ parts }) => parts.some(({ part }) => part.id === partIds[0]));
    if (plate) toPlate(plate.number);
  };
  return {
    scene: { shown: marked, cube, onPick: (partId, atMm) => setSpot({ partIds: [partId], atMm }) },
    panel: {
      report, failed: isRead && !read.reading, shown, toPlate, sizeMm, spot,
      onShow: (notice) => {
        setOpenKey(notice && keyOf(notice));
        const plate = notice && plateOf(notice);
        if (plate) toPlate(plate.number);
      },
      isOnPlate: (notice) => plateOf(notice) !== undefined,
      requestFor: (notices) => requestOf(model.manifest, printer, notices),
      nameOf: (partId) => drawn.parts.find(({ id }) => id === partId)?.name ?? partId,
      spec: drawn.printSpec!,
      profile: {
        id: profileId, name: `${PRINTERS[printer].label}, ${kindOf(filament)}`, measures,
        onMeasure: (which, mm) => {
          const next = { ...measured, [profileId]: { ...measures, [which]: mm } };
          setMeasured(next);
          saveMeasured(next);
        },
        onCoupon: () => downloadFile(COUPON_FILE, new Blob([geometryToStl(couponGeometry())], isStl)),
      },
      onSpot: choose, onSize: setSizeMm,
      pieces: pieces && pieces.map(({ part, piece }) => ({
        partId: part.id,
        ...('refused' in piece ? { says: piece.refused, refused: true, notices: [] } : { says: describePiece(piece, drawn.materials[part.materialId]!.densityKgM3), refused: false, notices: piece.notices }),
      })),
      onDownloadPieces: () => {
        for (const { file, piece } of pieces ?? []) if ('geometry' in piece) downloadFile(file, new Blob([geometryToStl(piece.geometry)], isStl));
      },
    },
  };
}
