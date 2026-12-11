import type { ReactNode } from 'react';
import { Icon } from './icon.js';

/** A switch: on is white, off is grey; a choice, never lime. */
export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="app-switch"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onChange(!checked)}
    />
  );
}

/** A tick box: white when ticked. */
export function Tick({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }) {
  return (
    <button type="button" className="app-tick" role="checkbox" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}>
      <Icon name="check" small />
    </button>
  );
}

/** A tick with its words; the whole line ticks. */
export function TickRow({ checked, onChange, children }: { checked: boolean; onChange: (next: boolean) => void; children: ReactNode }) {
  return (
    <button type="button" className="app-tickrow" role="checkbox" aria-checked={checked} onClick={() => onChange(!checked)}>
      <span className="app-tick" aria-hidden="true">
        <Icon name="check" small />
      </span>
      <span>{children}</span>
    </button>
  );
}

/** A checklist or step mark: done is filled white, to do a grey ring; n numbers a step. */
export function Mark({ done = false, n }: { done?: boolean; n?: number }) {
  const cls = `app-mark${done ? ' app-mark--done' : ''}${n !== undefined ? ' app-mark--n' : ''}`;
  return (
    <span className={cls} aria-hidden="true">
      {done ? <Icon name="check" small /> : n}
    </span>
  );
}

/** Segments of two to four in a page or a form: one tab chosen on raised grey. */
export function Seg<Id extends string>({
  options,
  chosen,
  onChoose,
  label,
  inPage = false,
}: {
  options: readonly { id: Id; label: string }[];
  chosen: Id;
  onChoose: (id: Id) => void;
  label: string;
  inPage?: boolean;
}) {
  const n = options.length;
  const cls = `app-seg${n === 2 ? ' app-seg--n2' : n === 3 ? ' app-seg--n3' : ''}${inPage ? ' app-seg--inpage' : ''}`;
  return (
    <div className={cls} role="tablist" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="tab" aria-selected={o.id === chosen} onClick={() => onChoose(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
