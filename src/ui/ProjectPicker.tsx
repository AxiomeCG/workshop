import { ChevronsUpDown } from 'lucide-react';
import { DEMOS } from '../demos';

type Props = {
  /** What is on screen. */
  name: string;
  title?: string;
  /** The dot before it. */
  on: boolean;
  /** Null for what is not in the list. */
  demoId: string | null;
  onDemo: (id: string) => void;
};

export function ProjectPicker({ name, title, on, demoId, onDemo }: Props) {
  return (
    <label className="model-name" title={title}>
      <span className={on ? 'dot on' : 'dot'} aria-hidden="true" />
      <span className="demo-name">{name}</span>
      <ChevronsUpDown aria-hidden="true" />
      {/* Over the name, and not seen: the phone and the keyboard get the list they know. */}
      <select aria-label="Project" value={demoId ?? ''} onChange={(event) => onDemo(event.target.value)}>
        {!demoId && (
          <option value="" disabled>
            {name}
          </option>
        )}
        {DEMOS.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
