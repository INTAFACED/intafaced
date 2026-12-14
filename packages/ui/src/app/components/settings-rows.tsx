import { useId, type ReactNode } from 'react';
import { Icon, type IconName } from './icon.js';

function Lead({ icon }: { icon?: IconName }) {
  return icon ? (
    <span className="app-row__lead">
      <Icon name={icon} small />
    </span>
  ) : null;
}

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
  sub?: ReactNode;
  value?: ReactNode;
  chosen: string;
  options: readonly { value: string; label: string; lang?: string }[];
  onChoose: (value: string) => void;
}) {
  const id = useId();
  return (
    <li>
      <div className="app-row app-pickrow">
        <Lead icon={icon} />
        <span className="app-row__main">
          <span className="app-row__name" id={`${id}-name`}>
            {name}
          </span>
          {sub != null && (
            <span className="app-row__sub" id={`${id}-sub`}>
              {sub}
            </span>
          )}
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
          aria-describedby={sub != null ? `${id}-sub` : undefined}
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

export function SwitchRow({
  icon,
  name,
  sub,
  label,
  checked,
  disabled = false,
  onChange,
}: {
  icon?: IconName;
  name: string;
  sub?: ReactNode;
  label?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  const id = useId();
  return (
    <li>
      <label className={`app-row app-row--plain${sub === undefined && !icon ? ' app-row--one' : ''}`} htmlFor={id}>
        <Lead icon={icon} />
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
            aria-label={label}
            aria-labelledby={label === undefined ? `${id}-name` : undefined}
            aria-describedby={sub === undefined ? undefined : `${id}-sub`}
            checked={checked}
            disabled={disabled}
            onChange={(event) => onChange(event.target.checked)}
          />
          <span className="app-switch" aria-hidden="true" />
        </span>
      </label>
    </li>
  );
}

export function FixedOn({ words }: { words: string }) {
  return (
    <span className="app-fixedon">
      <Icon name="lock" small />
      {words}
    </span>
  );
}

export function EndRow({ icon, name, sub, end }: { icon?: IconName; name: string; sub: ReactNode; end?: ReactNode }) {
  return (
    <li>
      <div className="app-row app-row--plain">
        <Lead icon={icon} />
        <span className="app-row__main">
          <span className="app-row__name">{name}</span>
          <span className="app-row__sub">{sub}</span>
        </span>
        {end}
      </div>
    </li>
  );
}
