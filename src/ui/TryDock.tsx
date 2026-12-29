import { Hand, Lamp, MapPin, PersonStanding, RotateCcw, Square, Vibrate, Volume2, VolumeX } from 'lucide-react';
import type { ReactNode } from 'react';

type Props = {
  demo: boolean;
  canDemo: boolean;
  onDemo: () => void;
  onShake: () => void;
  onRestart: () => void;
  room: boolean;
  onRoom: (on: boolean) => void;
  sound: boolean;
  onSound: (on: boolean) => void;
  pins: boolean;
  onPins: (on: boolean) => void;
  /** The dummy or the hand of the scenario; null when it has none. */
  actor: boolean | null;
  onActor: (on: boolean) => void;
};

/** The commands of Try it, at the bottom of the 3D view. */
export function TryDock({ demo, canDemo, onDemo, onShake, onRestart, room, onRoom, sound, onSound, pins, onPins, actor, onActor }: Props) {
  return (
    <div className="dock" role="toolbar" aria-label="Try it">
      <button type="button" className={demo ? 'main running' : 'main'} disabled={!canDemo} onClick={onDemo}>
        {demo ? <Square aria-hidden="true" /> : <Hand aria-hidden="true" />}
        {demo ? 'Stop' : 'Use it'}
      </button>
      <button type="button" onClick={onShake}>
        <Vibrate aria-hidden="true" />
        Shake
      </button>
      <button type="button" onClick={onRestart}>
        <RotateCcw aria-hidden="true" />
        Restart
      </button>
      <span className="dock-line" aria-hidden="true" />
      {actor !== null && <Switch label="Actor" on={actor} onChange={onActor} icon={<PersonStanding aria-hidden="true" />} />}
      <Switch label="Room" on={room} onChange={onRoom} icon={<Lamp aria-hidden="true" />} />
      <Switch
        label="Sound"
        on={sound}
        onChange={onSound}
        icon={sound ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}
      />
      <Switch label="Pins" on={pins} onChange={onPins} icon={<MapPin aria-hidden="true" />} />
    </div>
  );
}

type SwitchProps = { label: string; on: boolean; onChange: (on: boolean) => void; icon: ReactNode };

/** On a phone only the icon is left, so the name is also given apart. */
function Switch({ label, on, onChange, icon }: SwitchProps) {
  return (
    <button type="button" className="switch" aria-label={label} title={label} aria-pressed={on} onClick={() => onChange(!on)}>
      {icon}
      <span>{label}</span>
    </button>
  );
}
