import type { BomLine, Manifest } from './assemblySchema';
import { downloadFile } from './download';

export type Cut = { qty: number; sizeMm: [number, number, number] };

export type BomRow = {
  line: BomLine;
  /** The pieces to cut, largest side first; empty for hardware and finish. */
  cuts: Cut[];
};

export function bomRows(manifest: Manifest): BomRow[] {
  const parts = new Map(manifest.parts.map((part) => [part.id, part]));
  return manifest.bom.map((line) => {
    if (line.category !== 'panel') return { line, cuts: [] };
    const cuts = new Map<string, Cut>();
    for (const id of line.partIds ?? []) {
      const part = parts.get(id);
      if (!part) continue;
      const { x, y, z } = part.dimensionsMm;
      const sizeMm = [x, y, z].map((v) => Number(v.toFixed(1))).sort((a, b) => b - a) as Cut['sizeMm'];
      const key = sizeMm.join('x');
      const cut = cuts.get(key);
      if (cut) cut.qty += 1;
      else cuts.set(key, { qty: 1, sizeMm });
    }
    return { line, cuts: [...cuts.values()] };
  });
}

export function totalCostEur(manifest: Manifest): number {
  return manifest.bom.reduce((sum, line) => sum + line.estCostEur, 0);
}

function textCell(text: string): string {
  // A leading = + - @ would make a spreadsheet run the text as a formula.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** The cut list and hardware as CSV (RFC 4180). A line with several cut sizes has its cost on the first one. */
export function bomToCsv(manifest: Manifest): string {
  const rows = [
    ['Category', 'Name', 'Spec', 'Length (mm)', 'Width (mm)', 'Thickness (mm)', 'Qty', 'Unit', 'Est. cost (EUR)'],
  ];
  for (const { line, cuts } of bomRows(manifest)) {
    const head = [line.category, textCell(line.name), textCell(line.spec)];
    const cost = line.estCostEur.toFixed(2);
    const unit = textCell(line.unit);
    if (cuts.length <= 1) {
      const size = cuts[0]?.sizeMm.map(String) ?? ['', '', ''];
      rows.push([...head, ...size, String(line.qty), unit, cost]);
    } else {
      cuts.forEach((cut, i) =>
        rows.push([...head, ...cut.sizeMm.map(String), String(cut.qty), unit, i === 0 ? cost : '']),
      );
    }
  }
  rows.push(['Total', '', '', '', '', '', '', '', totalCostEur(manifest).toFixed(2)]);
  return rows.map((row) => row.join(',')).join('\r\n') + '\r\n';
}

export function downloadCsv(manifest: Manifest): void {
  // The byte order mark tells Excel that the file is UTF-8.
  downloadFile(`${manifest.id}-cut-list.csv`, new Blob(['\uFEFF', bomToCsv(manifest)], { type: 'text/csv;charset=utf-8' }));
}
