/** The light test of a model: what one sets, what is read from its walls, and what comes out of them in each filament. */

import { useEffect, useMemo, useState } from 'react';
import { candidatesFor, compare, lampProblems, shownIn, wallsToCompare, type Cell } from '../model/compareFilaments';
import { STAND_IN } from '../model/filaments';
import { shine } from '../model/lighting';
import type { Assembly } from '../model/loadAssembly';
import { inSlices, readWalls, type Reading } from '../model/wallReading';
import type { LampView } from '../scene/Lamps';
import type { Lighting } from './LightControls';

/** Null for a model without a lamp. The walls are read once the test is `open`. */
export function useLighting(assembly: Assembly, open: boolean): { controls: Lighting; lamps: LampView } | null {
  const { manifest } = assembly;
  const { lights } = manifest;
  const [dark, setDark] = useState(false);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [percent, setPercent] = useState(100);
  const [walls, setWalls] = useState(false);
  const [picked, setPicked] = useState<{ id: string; wallMm: number }>();
  const [reading, setReading] = useState<Reading>();
  const [rows, setRows] = useState<Cell[][]>();

  const candidates = useMemo(() => candidatesFor(manifest), [manifest]);
  useEffect(() => {
    if (!open) return;
    let gone = false;
    const stopped = () => gone;
    void (async () => {
      const read = await readWalls(assembly, stopped);
      if (gone || !read) return;
      setReading(read);
      const compared = await inSlices(compare(read, candidates, wallsToCompare(read)), stopped);
      if (compared) setRows(compared);
    })();
    return () => void (gone = true);
  }, [assembly, candidates, open]);

  const shown = candidates.find(({ id }) => id === picked?.id) ?? shownIn(candidates);
  const now = useMemo(() => reading && shine(reading, { ...shown?.choice, wallMm: picked?.wallMm }), [reading, shown, picked?.wallMm]);
  // Set for a clear plastic, whatever the walls are in: this is how the others look dimmer.
  const most = useMemo(() => reading && shine(reading, { optics: STAND_IN.optics! }), [reading]);
  const light = useMemo(() => (reading && now && most ? { reading, now, most } : null), [reading, now, most]);
  if (!lights) return null;

  return {
    // The colors of the walls are read in a lit room, without the lamps.
    lamps: { dark: dark && !walls, off, percent: walls ? 0 : percent, walls, light },
    controls: {
      lights, dark, onDark: setDark, off, percent, onPercent: setPercent, walls, onWalls: setWalls,
      onLamp: (id, on) => setOff((before) => new Set(on ? [...before].filter((one) => one !== id) : [...before, id])),
      problems: most ? lampProblems(lights, candidates, most, rows?.flat() ?? []) : [],
      wallsMm: now && now.wallsMm,
      clearest: now?.clearest ?? 0,
      filaments: shown && {
        candidates, rows, shown,
        columnsMm: reading ? wallsToCompare(reading) : [],
        usualMm: reading?.wallsMm?.usual,
        wallMm: picked?.wallMm ?? reading?.wallsMm?.usual,
        onPick: (id, wallMm) => setPicked({ id, wallMm }),
      },
    },
  };
}
