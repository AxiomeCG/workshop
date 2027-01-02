import { Copy, Download, Ruler, Scissors, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { PrintSpec } from '../model/assemblySchema';
import { alongOf, type FitAnswer } from '../print/fits';
import { amountOf, FROM_NAMES, LEVEL_NAMES, LEVELS, mm, NOT_SEEN, round, TITLES, type Level, type Notice } from '../print/notices';
import type { PrintReport } from '../print/printability';
import { DRAWN_MM, problemWithMeasure, type Measures } from '../print/profile';
import { PIECE_MM } from '../print/testPiece';
import { Choice, Range } from './controls';
import type { PrintChecks as Checks } from './usePrintChecks';

const LIST_ID = 'before-you-print';

const COUNTED: Record<Level, [one: string, more: string]> = { error: ['error', 'errors'], warn: ['warning', 'warnings'], unchecked: ['not checked', 'not checked'], note: ['note', 'notes'] };
/** How much there is of each. What is not found is no promise. */
function countOf(notices: Notice[]): string {
  const counts = LEVELS.flatMap((level) => {
    const count = notices.filter((one) => one.level === level).length;
    return count > 0 ? [`${count} ${COUNTED[level][count === 1 ? 0 : 1]}`] : [];
  });
  if (notices.some(({ level }) => level !== 'note')) return counts.join(', ');
  return counts.length > 0 ? `${counts[0]}, and nothing else found in what Workshop can check.` : 'Nothing found in what Workshop can check.';
}
const summaryOf = ({ report, failed }: Checks, count = countOf): string => (report ? count(report.notices) : failed ? 'Not checked: the meshes could not be read.' : 'Checking the meshes…');
const withoutNotes = (notices: Notice[]) => countOf(notices.filter(({ level }) => level !== 'note'));

/** Once the page has drawn it, and gone back to the top for a new stage. What is higher than the panel is read from its first line. */
function useInView(wanted: unknown) {
  const ref = useRef<HTMLDivElement & HTMLLIElement & HTMLElement>(null);
  useEffect(() => {
    if (!wanted) return;
    const frame = requestAnimationFrame(() => {
      const panel = ref.current?.closest('.panel-content');
      ref.current?.scrollIntoView?.({ block: panel && ref.current.offsetHeight > panel.clientHeight ? 'start' : 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [wanted]);
  return ref;
}

/** One line over the files: what is under it is out of sight on a phone. `plate` is given where the list is not there. */
export function ChecksSummary({ checks, plate }: { checks: Checks; plate?: number }) {
  const serious = checks.failed || checks.report?.notices.some(({ level }) => level !== 'note');
  return (
    <button
      type="button"
      className={serious ? 'note caution checks-summary' : 'note checks-summary'}
      onClick={() => {
        if (plate !== undefined) checks.toPlate(plate);
        requestAnimationFrame(() => {
          document.getElementById(LIST_ID)?.scrollIntoView?.({ block: 'start' });
        });
      }}
    >
      {serious ? <TriangleAlert aria-hidden="true" /> : <Ruler aria-hidden="true" />}
      <span>{`Before you print: ${summaryOf(checks, withoutNotes).replace(/^N/, 'n').replace(/\.$/, '')}`}</span>
    </button>
  );
}

/** What may go wrong with a print, before a slicer has it; a small piece to try first; and the printer it is judged by. */
export function PrintChecks({ checks }: { checks: Checks }) {
  const { report, shown, requestFor } = checks;
  const notices = report?.notices ?? [];
  const toMend = notices.filter(({ level }) => level !== 'note');
  return (
    <>
      <section className="panel-section" aria-label="Before you print" id={LIST_ID}>
        <h2>Before you print</h2>
        <p role="status">{summaryOf(checks)}</p>
        {notices.length > 0 && (
          <ul className="findings">
            {notices.map((notice, i) => (
              <Finding key={i} notice={notice} open={notice === shown} checks={checks} />
            ))}
          </ul>
        )}
        {toMend.length > 1 && <CopyRequest label={`Copy all ${toMend.length} as one request`} text={() => requestFor(toMend)} />}
        {report && report.fits.length > 0 && <Fits fits={report.fits} checks={checks} />}
        {report && <Amounts report={report} spec={checks.spec} />}
        <details>
          <summary>What this does not see</summary>
          <ul className="not-seen">
            {NOT_SEEN.map((one) => (
              <li key={one}>{one}</li>
            ))}
          </ul>
        </details>
      </section>
      <TestPieces checks={checks} />
      <Printer checks={checks} />
    </>
  );
}

/** What is between two backticks is a name in the file. */
const inLetters = (text: string): ReactNode => text.split('`').map((part, i) => (i % 2 === 1 ? <code key={i}>{part}</code> : part));

/** Each with where it comes from. */
const Numbers = ({ rows }: { rows: [name: string, amount: string, from: string][] }) => (
  <dl className="facts numbers">
    {rows.map(([name, amount, from]) => (
      <div key={name}>
        <dt>{name}</dt>
        <dd>
          {amount} <small className="muted">{from}</small>
        </dd>
      </div>
    ))}
  </dl>
);

/** Worth knowing before a long print, also when nothing is wrong: how much plastic it takes, and the room that is left. */
function Amounts({ report: { grams, room }, spec }: { report: PrintReport; spec: PrintSpec }) {
  const inGrams = (value: number) => round(value, value < 10 ? 1 : 0);
  const says = `the file says ${spec.grams} g`;
  return (
    <Numbers
      rows={[
        grams ? ['Weight', `${inGrams(grams.low)} to ${inGrams(grams.high)} g`, `${FROM_NAMES.mesh}, usual settings${spec.supports ? ', without supports' : ''}; ${says}`] : ['Weight', 'Not checked', `a mesh has no inside; ${says}`],
        ...(room ? [[room.name, `${mm(Math.abs(room.leftMm))} ${room.leftMm < 0 ? 'too little' : 'left'}${room.turned ? ', turned by a quarter' : ''}`, FROM_NAMES.mesh] satisfies [string, string, string]] : []),
      ]}
    />
  );
}

function Finding({ notice, open, checks }: { notice: Notice; open: boolean; checks: Checks }) {
  const { code, level, partIds, atMm, message, fix, evidence, marks } = notice;
  const id = useId();
  const row = useInView(open);
  return (
    <li ref={row} className="finding" data-level={level}>
      <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => checks.onShow(open ? null : notice)}>
        <span className="finding-level">{LEVEL_NAMES[level]}</span>
        <strong>{TITLES[code]}</strong>
        <span>{inLetters(message)}</span>
      </button>
      {open && (
        <div id={id} className="finding-more">
          {marks.length > 0 && !checks.isOnPlate(notice) && <p className="muted">Not shown: this is on no plate.</p>}
          <p>{inLetters(fix)}</p>
          {evidence.length > 0 && <Numbers rows={evidence.map((one) => [one.name, amountOf(one), FROM_NAMES[one.from]])} />}
          <CopyRequest label="Copy this request" text={() => checks.requestFor([notice])}>
            {atMm && (
              <button type="button" className="button" onClick={() => checks.onSpot({ partIds, atMm })}>
                <Scissors aria-hidden="true" /> Test piece here
              </button>
            )}
          </CopyRequest>
        </div>
      )}
    </li>
  );
}

/** Puts it on the clipboard, or shows it where a page may not do that. */
function CopyRequest({ label, text, children }: { label: string; text: () => string; children?: ReactNode }) {
  const [done, setDone] = useState<'copied' | 'refused' | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setDone('copied');
    } catch {
      // Not allowed, or not there: only a page on https has a clipboard.
      setDone('refused');
    }
  };
  return (
    <div className="copy-request">
      <div className="buttons">
        <button type="button" className="button" onClick={() => void copy()}>
          <Copy aria-hidden="true" /> {label}
        </button>
        {children}
      </div>
      {done === 'copied' && (
        <p role="status" className="muted">
          Copied
        </p>
      )}
      {done === 'refused' && (
        <label className="muted">
          This page may not copy by itself: copy it from here.
          <textarea className="text-input" readOnly rows={6} value={text()} onFocus={(event) => event.target.select()} />
        </label>
      )}
    </div>
  );
}

const ANSWERS: Record<FitAnswer['answer'], string> = { good: 'Good', overlap: 'Overlap', 'too-tight': 'Too tight', 'too-loose': 'Too loose', 'out-of-reach': 'Out of reach', unchecked: 'Not checked' };

/** What was measured, or why nothing was. */
function foundOf({ answer, kind, gapMm, held, overlapMm, way, why }: FitAnswer): string {
  if (answer === 'overlap') return `${overlapMm} mm into each other`;
  const gap = gapMm === null ? (why ? 'not measured' : 'no gap to measure') : `${gapMm} mm ${held && kind !== 'touch' ? 'on each side' : 'apart'}${alongOf(way)}`;
  return why ? `${gap}: ${why}` : gap;
}

/** All that the file says of parts that go together, also what is right: nobody else says that it was checked. */
function Fits({ fits, checks: { nameOf } }: { fits: FitAnswer[]; checks: Checks }) {
  return (
    <table className="checks fits" aria-label="Fits">
      <tbody>
        {fits.map((fit) => (
          <FitRow key={fit.id} fit={fit} nameOf={nameOf} />
        ))}
      </tbody>
    </table>
  );
}

function FitRow({ fit, nameOf }: { fit: FitAnswer; nameOf: Checks['nameOf'] }) {
  const { kind, partIds, answer, wantedMm, measured, remark } = fit;
  return (
    <tr className={answer === 'good' ? undefined : 'off'}>
      <th scope="row">
        {partIds.map(nameOf).join(' + ')}
        <small className="muted">{[kind, foundOf(fit), ...(wantedMm ? [`${wantedMm.from} to ${wantedMm.to} mm wanted, usual values${measured ? ' and what you measured' : ''}`] : [])].join(' · ')}</small>
        {remark && <small className="muted">{remark}</small>}
      </th>
      <td>
        <strong className={`verdict ${answer === 'good' ? 'pass' : answer === 'overlap' || answer === 'out-of-reach' ? 'fail' : 'unsure'}`}>{ANSWERS[answer]}</strong>
      </td>
    </tr>
  );
}

function TestPieces({ checks }: { checks: Checks }) {
  const { report, spot, onSpot, sizeMm, onSize, pieces, onDownloadPieces, nameOf } = checks;
  const section = useInView(spot);
  const there = report?.fits.filter(({ atMm }) => atMm !== null) ?? [];
  const files = pieces?.filter(({ refused }) => !refused).length ?? 0;
  return (
    <section className="panel-section" aria-label="Test piece" ref={section}>
      <h2>Test piece</h2>
      <p>{spot ? `A cube out of ${spot.partIds.map((id) => `“${nameOf(id)}”`).join(' and ')}, around x ${spot.atMm[0]}, y ${spot.atMm[1]}, z ${spot.atMm[2]} mm.` : 'Print the clip before the whole box: touch a part on the plate where it matters, and only that piece is cut out.'}</p>
      {there.length > 0 && (
        <Choice
          label="Or both parts of a fit"
          options={there.map(({ id, partIds }) => ({ value: id, label: partIds.map(nameOf).join(' + ') }))}
          value={spot?.fitId ?? ''}
          onChange={(fitId) => {
            const { partIds, atMm } = there.find(({ id }) => id === fitId)!;
            onSpot({ partIds, atMm: atMm!, fitId });
          }}
        />
      )}
      {spot && (
        <>
          <Range label="Size" min={PIECE_MM.least} max={PIECE_MM.most} value={sizeMm} display={`${sizeMm} mm`} onChange={onSize} />
          <div role="status" className="pieces">
            {pieces === undefined && <p className="muted">Cutting…</p>}
            {pieces === null && <p className="place-note">Not cut: the mesh could not be read.</p>}
            {pieces?.map(({ partId, says, refused, notices }) => (
              <div key={partId}>
                {pieces.length > 1 && <strong>{nameOf(partId)}</strong>}
                <p className={refused ? 'place-note' : undefined}>{says}</p>
                {notices.length > 0 && <p className="muted">{`It may go wrong too: ${[...new Set(notices.map(({ code }) => TITLES[code].toLowerCase()))].join(', ')}.`}</p>}
              </div>
            ))}
          </div>
          {files > 0 && (
            <button type="button" className="button wide" onClick={onDownloadPieces}>
              <Download aria-hidden="true" /> {files === 1 ? 'Download test piece' : `Download ${files} test pieces`}
            </button>
          )}
          <button type="button" className="button wide" onClick={() => onSpot(null)}>
            Clear
          </button>
        </>
      )}
    </section>
  );
}

function Printer({ checks: { profile } }: { checks: Checks }) {
  const { id, name, measures, onMeasure, onCoupon } = profile;
  const known = [measures.outsideMm, measures.holeMm].filter((mm) => mm !== undefined).length;
  return (
    <section className="panel-section" aria-label="Your printer">
      <h2>Your printer</h2>
      <p>
        <strong>{name}</strong>
        <span className="muted">{known === 0 ? ': usual values, not measured.' : known === 1 ? ': half measured, usual values for the rest.' : ': measured.'}</span>
      </p>
      <p>How much room two parts need depends on your printer. Print the coupon once, put a caliper on it, and type what you read.</p>
      <button type="button" className="button wide" onClick={onCoupon}>
        <Download aria-hidden="true" /> Download coupon
      </button>
      {/* What was typed for another printer is not for this one. */}
      <div className="measures" key={id}>
        <MeasureField which="outsideMm" label="Width" measures={measures} onMeasure={onMeasure} />
        <MeasureField which="holeMm" label="Hole" measures={measures} onMeasure={onMeasure} />
      </div>
    </section>
  );
}

/** What is not a measure of the coupon changes nothing. */
function MeasureField({ which, label, measures, onMeasure }: { which: keyof Measures; label: string } & Pick<Checks['profile'], 'measures' | 'onMeasure'>) {
  const [text, setText] = useState(() => String(measures[which] ?? ''));
  const [left, setLeft] = useState(true);
  const id = useId();
  const valueOf = (typed: string) => (typed.trim() === '' ? Number.NaN : Number(typed.trim().replace(',', '.')));
  const problem = text.trim() === '' ? null : problemWithMeasure(which, valueOf(text));
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>{`${label}, drawn ${DRAWN_MM[which].toFixed(2)} mm`}</label>
      <input
        id={id}
        className="text-input"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder="Not measured"
        value={text}
        aria-invalid={left && problem !== null}
        onBlur={() => setLeft(true)}
        onChange={({ target: { value } }) => {
          setLeft(false);
          setText(value);
          const mm = valueOf(value);
          onMeasure(which, problemWithMeasure(which, mm) === null ? mm : undefined);
        }}
      />
      {left && problem && (
        <p role="alert" className="place-note">
          {problem}
        </p>
      )}
    </div>
  );
}
