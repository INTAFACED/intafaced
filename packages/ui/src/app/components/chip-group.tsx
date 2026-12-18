import { stepFocus } from '../../components/step-focus.js';
import type { ReactNode } from 'react';

export function ChipGroup<Id extends string>({
  options,
  chosen,
  onChoose,
  label,
  spread = false,
  quick = false,
  scroll = false,
}: {
  options: readonly { id: Id; label: string; name?: string; count?: ReactNode }[];
  chosen: Id | null;
  onChoose: (id: Id) => void;
  label: string;
  spread?: boolean;
  quick?: boolean;
  scroll?: boolean;
}) {
  const cls = `app-chips${spread ? ' app-chips--spread' : ''}${quick ? ' app-chips--quick' : ''}${scroll ? ' app-chips--scroll' : ''}`;
  return (
    <div
      className={cls}
      role="group"
      aria-label={label}
      onKeyDown={scroll ? (event) => stepFocus(event, 'button:enabled', 'row') : undefined}
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className="app-chip"
          aria-pressed={!quick && o.id === chosen}
          aria-label={o.name}
          onClick={() => onChoose(o.id)}
        >
          {o.label}
          {o.count !== undefined && <span className="app-chip__n">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}
