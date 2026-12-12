import { useId, type ReactNode } from 'react';
import { Icon, type IconName } from '@intafaced/ui/app';

/**
 * Settings' rows (/view, as drawn): a name over its line, the chosen value and a chevron at the end. A pick row's whole
 * band is the device's own choice list (a native select named by the row's name), so one tap opens it.
 */
export function PickRow({
  icon,
  name,
  sub,
  value,
  chosen,
  options,
  onChoose,
}: {
  icon: IconName;
  name: string;
  sub: ReactNode;
  value?: ReactNode;
  chosen: string;
  options: readonly { value: string; label: string; lang?: string }[];
  onChoose: (value: string) => void;
}) {
  const id = useId();
  return (
    <li>
      <div className="app-row app-pickrow">
        <span className="app-row__lead">
          <Icon name={icon} small />
        </span>
        <span className="app-row__main">
          <span className="app-row__name" id={`${id}-name`}>
            {name}
          </span>
          <span className="app-row__sub" id={`${id}-sub`}>
            {sub}
          </span>
        </span>
        {value !== undefined && (
          <span className="app-row__end">
            <span className="app-label app-t2">{value}</span>
          </span>
        )}
        <span className="app-row__chev">
          <Icon name="chev" small />
        </span>
        <select
          className="app-pickrow__in"
          aria-labelledby={`${id}-name`}
          aria-describedby={`${id}-sub`}
          value={chosen}
          onChange={(event) => onChoose(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value} lang={option.lang}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
    </li>
  );
}

/** A row whose end is a switch (a native checkbox drawn as the kit's switch, named by the row's name). */
export function SwitchRow({
  icon,
  name,
  sub,
  checked,
  onChange,
}: {
  icon?: IconName;
  name: string;
  sub?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  const id = useId();
  return (
    <li>
      <label className={`app-row app-row--plain${sub === undefined ? ' app-row--one' : ''}`} htmlFor={id}>
        {icon && (
          <span className="app-row__lead">
            <Icon name={icon} small />
          </span>
        )}
        <span className="app-row__main">
          <span className="app-row__name" id={`${id}-name`}>
            {name}
          </span>
          {sub !== undefined && (
            <span className="app-row__sub" id={`${id}-sub`}>
              {sub}
            </span>
          )}
        </span>
        <span className="app-switchbox">
          <input
            id={id}
            type="checkbox"
            className="app-choice__in"
            aria-labelledby={`${id}-name`}
            aria-describedby={sub === undefined ? undefined : `${id}-sub`}
            checked={checked}
            onChange={(event) => onChange(event.target.checked)}
          />
          <span className="app-switch" aria-hidden="true" />
        </span>
      </label>
    </li>
  );
}

/** A row that is always on: a lock and "On" at its end, never a switch. */
export function FixedRow({ name, sub, on }: { name: string; sub: ReactNode; on: string }) {
  return (
    <li>
      <div className="app-row app-row--plain">
        <span className="app-row__main">
          <span className="app-row__name">{name}</span>
          <span className="app-row__sub">{sub}</span>
        </span>
        <span className="app-fixedon">
          <Icon name="lock" small />
          {on}
        </span>
      </div>
    </li>
  );
}
