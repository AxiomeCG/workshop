import { useId, type PointerEvent } from 'react';
import type { BarPlan, Rect, SheetPlan } from '../model/cutPlan';
import { formatLength, formatSize, type BattenStock, type PanelStock, type UnitSystem } from '../model/storeCatalog';

export type Picking = {
  /** The piece that is lit, here and in 3D. */
  litId: string | null;
  onPick: (partId: string | null) => void;
  onPreview: (partId: string | null) => void;
};

/** Units of a drawing, about one pixel of the panel each, so that the text has one size on every board. */
const WIDTH = 388;
const TEXT = 11;
/** Width of a letter, as a share of its height. */
const LETTER = 0.58;
const EDGE = 1;

/** On a board, the unit is only written once: with the size of the board. */
const short = (sizesMm: number[], system: UnitSystem) => formatSize(sizesMm, system).replace(/ mm$/, '');

/** Lines of text in the middle of a box, turned or made smaller when they do not fit; the last line goes first. */
function Fitted({ box, lines, className }: { box: Rect; lines: string[]; className?: string }) {
  const needed = Math.max(...lines.map((line) => line.length)) * TEXT * LETTER + 6;
  const turned = needed > box.w && box.h > box.w;
  const [along, across] = turned ? [box.h, box.w] : [box.w, box.h];
  const size = TEXT * Math.min(1, along / needed);
  if (size < TEXT * 0.72 || across < size * 1.1) return null;
  const shown = across < lines.length * size * 1.25 ? lines.slice(0, 1) : lines;
  const x = box.x + box.w / 2;
  const y = box.y + box.h / 2;
  return (
    <text className={className} fontSize={size} transform={`translate(${x} ${y})${turned ? ' rotate(-90)' : ''}`}>
      {shown.map((line, i) => (
        <tspan key={line} x={0} y={(i - (shown.length - 1) / 2) * size * 1.25} className={i > 0 ? 'size' : undefined}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

function Hatching({ id }: { id: string }) {
  return (
    <defs>
      <pattern id={id} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1={0} y1={0} x2={0} y2={6} className="hatch" />
      </pattern>
    </defs>
  );
}

type PieceProps = Picking & { partId: string; name: string; size: string; box: Rect; color: string; lines: string[] };

function Piece({ partId, name, size, box, color, lines, litId, onPick, onPreview }: PieceProps) {
  const lit = partId === litId;
  const forMouse = (id: string | null) => (event: PointerEvent) => event.pointerType === 'mouse' && onPreview(id);
  return (
    <g
      className={lit ? 'piece picked' : 'piece'}
      data-part={partId}
      onClick={() => onPick(partId)}
      onPointerEnter={forMouse(partId)}
      onPointerLeave={forMouse(null)}
    >
      <title>{`${name}, ${size}`}</title>
      <rect x={box.x} y={box.y} width={box.w} height={box.h} style={{ '--wood': color } as React.CSSProperties} />
      <Fitted box={box} lines={lines} />
    </g>
  );
}

/** A dashed line in the middle of what the blade takes. */
function CutLine({ cut }: { cut: Rect }) {
  const across = cut.h > cut.w;
  const [x, y] = [cut.x + cut.w / 2, cut.y + cut.h / 2];
  return across ? (
    <line className="cut" x1={x} x2={x} y1={cut.y} y2={cut.y + cut.h} />
  ) : (
    <line className="cut" x1={cut.x} x2={cut.x + cut.w} y1={y} y2={y} />
  );
}

type SheetProps = Picking & {
  sheet: SheetPlan;
  stock: PanelStock;
  system: UnitSystem;
  color: string;
  /** What a screen reader says of the drawing. */
  label: string;
};

export function SheetDiagram({ sheet, stock, system, color, label, ...picking }: SheetProps) {
  const hatching = useId();
  const [left, top] = [20, 18];
  const scale = (WIDTH - left - EDGE) / stock.lengthMm;
  const board = { x: left, y: top, w: stock.lengthMm * scale, h: stock.widthMm * scale };
  const drawn = ({ x, y, w, h }: Rect): Rect => ({ x: left + x * scale, y: top + y * scale, w: w * scale, h: h * scale });
  const rest = sheet.offcuts.reduce<Rect | null>((best, one) => (best && best.w * best.h >= one.w * one.h ? best : one), null);
  return (
    <svg className="diagram" viewBox={`0 0 ${WIDTH} ${board.y + board.h + EDGE}`} role="img" aria-label={label}>
      <Hatching id={hatching} />
      <text className="measure" fontSize={TEXT} x={board.x + board.w / 2} y={7}>
        {formatLength(stock.lengthMm, system)}
      </text>
      <text className="measure" fontSize={TEXT} transform={`translate(8 ${board.y + board.h / 2}) rotate(-90)`}>
        {formatLength(stock.widthMm, system)}
      </text>
      <rect className="board" x={board.x} y={board.y} width={board.w} height={board.h} fill={`url(#${hatching})`} />
      {rest && <Fitted className="offcut" box={drawn(rest)} lines={['Offcut', short([rest.w, rest.h], system)]} />}
      {sheet.placements.map(({ partId, name, ...place }) => {
        const size = short([Math.max(place.w, place.h), Math.min(place.w, place.h)], system);
        return (
          <Piece key={partId} {...picking} partId={partId} name={name} size={size} box={drawn(place)} color={color} lines={[name, size]} />
        );
      })}
      {sheet.cuts.map((cut) => (
        <CutLine key={`${cut.x} ${cut.y}`} cut={drawn(cut)} />
      ))}
    </svg>
  );
}

type BarProps = Picking & { bar: BarPlan; stock: BattenStock; system: UnitSystem; color: string; label: string };

/** The length is to scale; the height is not, or a 2 m bar would be a thread. */
export function BarDiagram({ bar, stock, system, color, label, ...picking }: BarProps) {
  const hatching = useId();
  const [left, right, height] = [EDGE, 14, 34];
  const scale = (WIDTH - left - right) / stock.lengthMm;
  const at = (mm: number) => left + mm * scale;
  const [step, every] = system === 'metric' ? [100, 5] : [25.4 * 4, 3];
  const ticks = Array.from({ length: Math.floor(stock.lengthMm / step + 0.01) + 1 }, (_, i) => i);
  const offcut = { x: at(stock.lengthMm - bar.offcutMm), y: EDGE, w: bar.offcutMm * scale, h: height };
  return (
    <svg className="diagram" viewBox={`0 0 ${WIDTH} ${height + 26}`} role="img" aria-label={label}>
      <Hatching id={hatching} />
      <rect className="board" x={left} y={EDGE} width={stock.lengthMm * scale} height={height} fill={`url(#${hatching})`} />
      <Fitted className="offcut" box={offcut} lines={[`Offcut ${formatLength(bar.offcutMm, system)}`]} />
      {bar.pieces.map(({ partId, name, startMm, lengthMm }) => (
        <Piece
          key={partId}
          {...picking}
          partId={partId}
          name={name}
          size={formatLength(lengthMm, system)}
          box={{ x: at(startMm), y: EDGE, w: lengthMm * scale, h: height }}
          color={color}
          lines={[short([lengthMm], system)]}
        />
      ))}
      {bar.cutsMm.map((mm) => (
        <line key={mm} className="cut" x1={at(mm + 1.5)} x2={at(mm + 1.5)} y1={0} y2={height + 2 * EDGE} />
      ))}
      {ticks.map((i) => {
        const x = at(i * step);
        const strong = i % every === 0;
        return (
          <g key={i} className="tick">
            <line x1={x} x2={x} y1={height + 3} y2={height + (strong ? 9 : 6)} />
            {strong && (
              <text className="measure" fontSize={TEXT} x={x} y={height + 18} style={{ textAnchor: i === 0 ? 'start' : 'middle' }}>
                {short([i * step], system)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
