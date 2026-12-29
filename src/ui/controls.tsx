import { useId, type ReactNode } from 'react';

/** Counts as they are written on a drawing: 01, 02… */
export const twoDigits = (value: number) => String(value).padStart(2, '0');

type ChoiceProps<T extends string | number> = {
  label: string;
  /** What the choice gives, across from the label. */
  result?: ReactNode;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
};

/** A row of buttons of which one is on. */
export function Choice<T extends string | number>({ label, result, options, value, onChange }: ChoiceProps<T>) {
  const id = useId();
  // Full rows: 4 fit in one, 6 make two rows of 3.
  const columns = options.length <= 4 ? options.length : 3;
  return (
    <div className="field">
      <div className="field-row">
        <span className="field-label" id={id}>
          {label}
        </span>
        {result}
      </div>
      <div className="choice" role="group" aria-labelledby={id} style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

type RangeProps = {
  label: string;
  value: number;
  min?: number;
  max: number;
  step?: number;
  display: string;
  disabled?: boolean;
  onChange: (value: number) => void;
};

export function Range({ label, value, min = 0, max, step = 1, display, disabled, onChange }: RangeProps) {
  const id = useId();
  const filled = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className="field">
      <div className="field-row">
        <label className="field-label" htmlFor={id}>
          {label}
        </label>
        <output className="field-value" htmlFor={id}>
          {display}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={{ '--filled': `${filled}%` } as React.CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}

type ToggleProps = { label: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void };

export function Toggle({ label, checked, disabled, onChange }: ToggleProps) {
  return (
    <label className="toggle">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="toggle-track" aria-hidden="true" />
    </label>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
