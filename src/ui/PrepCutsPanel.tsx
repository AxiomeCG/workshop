import { Check, Printer, Recycle, Scissors, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import type { Manifest, Part } from '../model/assemblySchema';
import { boardsCost, type Savings } from '../model/costOptimizer';
import { KERF_MM, sidesMm, usagePct, type CutPlan } from '../model/cutPlan';
import { offcutIdeas, type OffcutIdea } from '../model/offcutIdeas';
import { prepTasks } from '../model/prepTasks';
import { formatLength, formatSize, STORES, type PanelStock, type Store } from '../model/storeCatalog';
import { Choice, Toggle } from './controls';
import { BarDiagram, SheetDiagram, type Picking } from './CutDiagrams';

type Props = {
  manifest: Manifest;
  plan: CutPlan;
  store: Store;
  onStore: (id: Store['id']) => void;
  /** One board less, when the store allows it; `plan` already follows it while `saving`. */
  savings: Savings | null;
  saving: boolean;
  onSaving: (on: boolean) => void;
  pickedId: string | null;
  previewId: string | null;
  onPick: (partId: string | null) => void;
  onPreview: (partId: string | null) => void;
  /** The tasks that are ticked. */
  done: ReadonlySet<string>;
  onDone: (done: ReadonlySet<string>) => void;
};

/** A board this much thinner or thicker than the model changes what fits between two others. */
const THICKNESS_MATTERS_MM = 1;

export function PrepCutsPanel(props: Props) {
  const { manifest, plan, store, onStore, savings, saving, pickedId, previewId, done, onDone } = props;
  const { system, currency, retailers } = store;
  const { panels, linear, unplaced } = plan;
  const tasks = useMemo(() => prepTasks(manifest, store), [manifest, store]);
  const ideas = useMemo(() => offcutIdeas(plan, system), [plan, system]);

  // A part picked in 3D may be on a board that is out of sight; one picked here is not.
  const content = useRef<HTMLDivElement>(null);
  const pickedHere = useRef(pickedId);
  const picking: Picking = {
    litId: previewId ?? pickedId,
    onPick: (partId) => {
      const next = partId === pickedId ? null : partId;
      pickedHere.current = next;
      props.onPick(next);
    },
    onPreview: props.onPreview,
  };
  useEffect(() => {
    if (pickedId === null || pickedId === pickedHere.current) return;
    pickedHere.current = pickedId;
    content.current?.querySelector('.piece.picked')?.closest('figure')?.scrollIntoView?.({ block: 'nearest' });
  }, [pickedId]);

  const colorOf = (materialId: string) => manifest.materials[materialId]!.color;
  const inBars = new Set(linear?.bars.flatMap((bar) => bar.pieces.map(({ partId }) => partId)));
  const cutIds = new Set([...inBars, ...panels.flatMap((p) => p.sheets.flatMap((s) => s.placements.map(({ partId }) => partId)))]);
  const pieces = (saving && savings ? savings.manifest : manifest).parts.filter((part) => cutIds.has(part.id));
  const shorterIds = new Set(saving ? savings?.shorter.map(({ part }) => part.id) : []);
  const barColor = colorOf(pieces.find((part) => inBars.has(part.id))?.materialId ?? Object.keys(manifest.materials)[0]!);
  const hardware = manifest.bom.filter(
    (line) => line.category !== 'panel' && !(line.partIds?.length && line.partIds.every((id) => cutIds.has(id))),
  );
  const inStoreSizes = (spec: string) => store.hardwareSizes.reduce((text, [from, to]) => text.replace(from, to), spec);

  const boards = panels.map(({ stock, sheetsNeeded }, i) => `${sheetsNeeded} × ${stock.short}${i === 0 ? ' birch panel' : ''}`);
  if (linear) boards.push(`${linear.barsNeeded} × ${linear.stock.short}`);
  const buy = `Buy at ${retailers[0]}: ${boards.join(', ')}${hardware.length > 0 ? ' + hardware' : ''}.`;
  const cost = boardsCost(plan);
  const oddBoards = panels.filter(({ stock }) => Math.abs(stock.actualMm - stock.modelMm) > THICKNESS_MATTERS_MM);

  return (
    <div className="cuts" ref={content}>
      <header className="print-title">
        <h1>{manifest.name}</h1>
        <p>{`Cut sheet for ${retailers.join(' or ')}, ${store.country}`}</p>
      </header>

      <section className="panel-section store" aria-label="Store">
        <Choice
          label="Store"
          options={STORES.map(({ id }) => ({ value: id, label: id === 'DE' ? 'DE / CH' : id }))}
          value={store.id}
          onChange={onStore}
        />
        <p className="muted">{`${retailers.join(' or ')}, ${store.country}`}</p>
      </section>

      {savings && <SavingsCard savings={savings} store={store} cost={cost} on={saving} onChange={props.onSaving} />}

      <section className="panel-section" aria-label="What to buy">
        <p className="buy" data-testid="buy">
          {buy}
        </p>
        <button type="button" className="button primary wide" onClick={() => window.print()}>
          <Printer aria-hidden="true" /> Print Cut Sheet
        </button>
      </section>

      <section className="panel-section plans" aria-label="Cut plan">
        <div className="legend-cuts">
          <span>
            <i className="cut-key" aria-hidden="true" />
            {`Saw cut, ${formatLength(KERF_MM, system)}`}
          </span>
          <span>
            <i className="offcut-key" aria-hidden="true" />
            Offcut
          </span>
        </div>
        {linear?.bars.map((bar, i) => {
          const which = linear.barsNeeded > 1 ? `, bar ${i + 1} of ${linear.barsNeeded}` : '';
          return (
            <figure key={i}>
              <figcaption>
                <strong>{linear.stock.label}</strong>
                <span>{`${bar.pieces.length} pieces${which}`}</span>
              </figcaption>
              <BarDiagram {...picking} bar={bar} stock={linear.stock} system={system} color={barColor} label={`${linear.stock.label}${which}`} />
            </figure>
          );
        })}
        {panels.map(({ materialId, stock, sheets, sheetsNeeded }) =>
          sheets.map((sheet, i) => {
            const which = `sheet ${i + 1} of ${sheetsNeeded}`;
            return (
              <figure key={`${materialId}-${i}`}>
                <figcaption>
                  <strong>{`${stock.short} birch, ${which}`}</strong>
                  <span>{`${Math.round(usagePct([sheet], stock))} % used`}</span>
                </figcaption>
                <SheetDiagram
                  {...picking}
                  sheet={sheet}
                  stock={stock}
                  system={system}
                  color={colorOf(materialId)}
                  label={`${stock.short}, ${which}`}
                />
              </figure>
            );
          }),
        )}
        {oddBoards.map(({ stock }) => (
          <p className="note" key={stock.short}>
            <TriangleAlert aria-hidden="true" />
            <span>{thicknessNote(stock, store)}</span>
          </p>
        ))}
        {unplaced.length > 0 && (
          <p className="note">
            <TriangleAlert aria-hidden="true" />
            <span>{`Not in this plan, no board here is right for them: ${unplaced.map(({ name }) => name).join(', ')}.`}</span>
          </p>
        )}
      </section>

      <section className="panel-section" aria-label="Cut list">
        <h2>{`Cut list (${pieces.length})`}</h2>
        <ul className="part-list">
          {pieces.map((part) => {
            const sizeOf = (one: Part) => {
              const [length, width] = sidesMm(one);
              return inBars.has(one.id) ? formatLength(length, system) : formatSize([length, width], system);
            };
            const size = sizeOf(part);
            const before = shorterIds.has(part.id) && manifest.parts.find(({ id }) => id === part.id);
            return (
              <li key={part.id}>
                <button
                  type="button"
                  aria-label={`${part.name}, ${size}`}
                  aria-pressed={part.id === pickedId}
                  onClick={() => picking.onPick(part.id)}
                >
                  <span className="swatch" style={{ backgroundColor: colorOf(part.materialId) }} />
                  <span className="part-name">{part.name}</span>
                  <span className="piece-size">
                    {size}
                    {before && <span className="muted">{`was ${sizeOf(before)}`}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="panel-section" aria-label="Shopping list">
        <h2>Shopping list</h2>
        <ul className="shopping">
          {panels.map((panel) => (
            <Item
              key={panel.stock.short}
              qty={`${panel.sheetsNeeded} ×`}
              name={panel.stock.label}
              spec={`${Math.round(panel.usagePct)} % used by the pieces`}
            />
          ))}
          {linear && <Item qty={`${linear.barsNeeded} ×`} name={linear.stock.label} />}
          {hardware.map((line) => (
            <Item
              key={line.name}
              qty={line.unit === 'pcs' ? `${line.qty} ×` : `${line.qty} ${line.unit}`}
              name={line.name}
              spec={inStoreSizes(line.spec)}
            />
          ))}
        </ul>
        <p className="muted">
          {`Boards and bar: about ${currency}${cost}, bought whole. This is an estimate: check prices and sizes in the store.`}
        </p>
      </section>

      {ideas.length > 0 && <OffcutsCard ideas={ideas} store={store} />}

      <section className="panel-section" aria-label="Before step 1">
        <h2>Before step 1</h2>
        <ul className="tasks">
          {tasks.map(({ id, title, detail }) => (
            <li key={id}>
              <label className="task">
                <input
                  type="checkbox"
                  checked={done.has(id)}
                  onChange={(event) => {
                    const next = new Set(done);
                    if (event.target.checked) next.add(id);
                    else next.delete(id);
                    onDone(next);
                  }}
                />
                <span className="task-box" aria-hidden="true">
                  <Check />
                </span>
                <span>
                  <strong>{title}</strong> <span className="muted">{detail}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Pieces of one thickness that fit on what is left of a thicker board: that board is one less to buy. */
function SavingsCard({ savings, store, cost, on, onChange }: {
  savings: Savings;
  store: Store;
  /** Of the plan that is shown. */
  cost: number;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  const { savedSheets, savedCost, parts, shorter, from, to } = savings;
  const { system } = store;
  const before = on ? cost + savedCost : cost;
  const arrow = ({ fromMm, toMm }: Savings['shorter'][number]) => `${formatLength(fromMm, system).replace(/ mm$/, '')} → ${formatLength(toMm, system)}`;
  const names = parts.map(({ name }) => name.toLowerCase());
  return (
    <section className={on ? 'panel-section savings on' : 'panel-section savings'} aria-label="Save on boards">
      <div className="savings-head">
        <Scissors aria-hidden="true" />
        <h2>{`Save ${savedSheets} sheet${savedSheets === 1 ? '' : 's'}`}</h2>
        <strong>{`−${store.currency}${savedCost}`}</strong>
      </div>
      <p>
        {`Cut the ${names.slice(0, -1).join(', ')}${names.length > 1 ? ' and ' : ''}${names.at(-1)} from the ${to.short} boards you already buy. `}
        {`No ${from.short} board is needed.`}
      </p>
      <Toggle label="Preview optimized" checked={on} onChange={onChange} />
      <p className="savings-cost">
        <span>Boards and bar</span>
        <span>
          <s>{`${store.currency}${before}`}</s> {`${store.currency}${before - savedCost}`}
        </span>
      </p>
      <p className="note">
        <TriangleAlert aria-hidden="true" />
        <span>
          {`These pieces get ${formatLength(to.modelMm - from.modelMm, system)} thicker than in the model. `}
          {shorter.length > 0 && 'The outside size stays the same: the optimized plan cuts what goes between them shorter.'}
        </span>
      </p>
      {shorter.length > 0 && (
        <ul className="shorter" aria-label="Shorter pieces">
          {[...new Set(shorter.map(({ part }) => part))].map((part) => (
            <li key={part.id}>{`${part.name}: ${shorter.filter((one) => one.part === part).map(arrow).join(', ')}`}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What is left is worth something: things to make, and the offcut each one comes from. */
function OffcutsCard({ ideas, store: { system } }: { ideas: OffcutIdea[]; store: Store }) {
  const sizeOf = ({ pieces, from }: OffcutIdea) => {
    const { lengthMm, widthMm } = pieces[0]!;
    const size = from.kind === 'bar' ? formatLength(lengthMm, system) : formatSize([lengthMm, widthMm], system);
    return pieces.length > 1 ? `${pieces.length} × ${size}` : size;
  };
  const placeOf = ({ from }: OffcutIdea) => {
    if (from.kind === 'bar') return `${from.stock.short}, ${formatLength(from.offcutMm, system)} left${from.of > 1 ? ` on bar ${from.number} of ${from.of}` : ''}`;
    const { w, h } = from.offcut;
    return `${from.stock.short} board, sheet ${from.number} of ${from.of}, offcut ${formatSize([Math.max(w, h), Math.min(w, h)], system)}`;
  };
  return (
    <section className="panel-section offcuts" aria-label="Use your offcuts">
      <h2>
        <Recycle aria-hidden="true" /> Use your offcuts
      </h2>
      <ul>
        {ideas.map((idea) => (
          <li key={idea.id}>
            <strong>{idea.name}</strong>
            <span className="piece-size">{sizeOf(idea)}</span>
            <span className="muted">{idea.how}</span>
            <span className="offcut-place">{placeOf(idea)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Item({ qty, name, spec }: { qty: string; name: string; spec?: string }) {
  return (
    <li>
      <span className="qty">{qty}</span>
      <span>
        {name}
        {spec && <span className="muted">{spec}</span>}
      </span>
    </li>
  );
}

function thicknessNote(stock: PanelStock, { system }: Store): string {
  const gap = stock.actualMm - stock.modelMm;
  return (
    `${stock.short} boards are ${formatLength(Math.abs(gap), system)} ${gap < 0 ? 'thinner' : 'thicker'} than the ` +
    `${stock.modelMm} mm of the model. Measure yours, and adjust the pieces that go between them before you cut.`
  );
}
