import { Box } from 'lucide-react';
import { useState } from 'react';

/** Opens the model in the room of the user on an iPhone, and downloads its USDZ anywhere else. */
export function ViewInRoom({ onOpen, compact = false }: { onOpen: () => Promise<void>; compact?: boolean }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const open = async () => {
    setState('busy');
    try {
      await onOpen();
      setState('idle');
    } catch {
      setState('failed');
    }
  };
  const button = (
    <button
      type="button"
      className={compact ? 'button ar' : 'button wide'}
      aria-label="View in room (AR)"
      title="On an iPhone, in your room. Elsewhere, a USDZ file."
      disabled={state === 'busy'}
      onClick={() => void open()}
    >
      <Box aria-hidden="true" /> {compact ? 'AR' : 'View in room (AR)'}
    </button>
  );
  const failed = state === 'failed' && (
    <p className="muted" role="alert">
      The AR file could not be made.
    </p>
  );
  return compact ? (
    <>
      {button}
      {failed}
    </>
  ) : (
    <div className="panel-section stack">
      {button}
      {failed}
    </div>
  );
}
