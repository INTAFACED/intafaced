import type { ReactNode } from 'react';
import { Switch } from './controls.js';
import { Icon } from './icon.js';

export function OptRow({ name, end, children }: { name: ReactNode; end?: ReactNode; children: ReactNode }) {
  return (
    <div className="app-optrow">
      <div className="app-optrow__lab">
        {name}
        {end !== undefined && <span>{end}</span>}
      </div>
      {children}
    </div>
  );
}

export function Secret({ value, testId, action }: { value: string; testId?: string; action?: ReactNode }) {
  return (
    <div className="app-secret">
      <code data-testid={testId}>{value}</code>
      {action}
    </div>
  );
}

export type MatrixCell = { on: boolean; locked?: boolean } | 'none' | { off: string };

export function Matrix({
  label,
  rowHead,
  channels,
  rows,
  onChange,
}: {
  label: string;
  rowHead?: string;
  channels: readonly { id: string; label: string; name?: string }[];
  rows: readonly { id: string; label: string; cells: Readonly<Record<string, MatrixCell>> }[];
  onChange: (row: string, channel: string, next: boolean) => void;
}) {
  return (
    <table className="app-matrix" aria-label={label}>
      <thead>
        <tr>
          <th scope="col">{rowHead ?? <span className="app-sr">Category</span>}</th>
          {channels.map((c) => (
            <th key={c.id} scope="col" aria-label={c.name}>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <th scope="row">{r.label}</th>
            {channels.map((c) => {
              const cell = r.cells[c.id] ?? 'none';
              const name = `${r.label}, ${c.name ?? c.label}`;
              return (
                <td key={c.id}>
                  {cell === 'none' ? (
                    <span className="app-matrix__off">-</span>
                  ) : 'off' in cell ? (
                    <span className="app-matrix__off" role="img" aria-label={`${name}: ${cell.off}`}>
                      ·
                    </span>
                  ) : cell.locked ? (
                    <span className="app-matrix__lock" role="img" aria-label={`${name}: always on`}>
                      <Icon name="lock" small />
                    </span>
                  ) : (
                    <Switch label={name} checked={cell.on} onChange={(next) => onChange(r.id, c.id, next)} />
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Unread() {
  return <span className="app-unread" role="img" aria-label="Unread" />;
}

export function Origin({ host, words }: { host: string; words?: ReactNode }) {
  return (
    <div className="app-origin">
      <Icon name="lock" small />
      <code>{host}</code>
      {words !== undefined && <span>{words}</span>}
    </div>
  );
}

export function LevelHead({ title, mark, children }: { title: ReactNode; mark?: ReactNode; children?: ReactNode }) {
  return (
    <div className="app-levelhead">
      <div className="app-levelhead__title">
        {mark}
        <span className="app-title">{title}</span>
      </div>
      {children !== undefined && <span className="app-label">{children}</span>}
    </div>
  );
}

export function ProfileHead({
  mark,
  name,
  sub,
  tags,
  href,
  label,
}: {
  mark: ReactNode;
  name: ReactNode;
  sub?: ReactNode;
  tags?: ReactNode;
  href: string;
  label: string;
}) {
  return (
    <div className="app-who">
      <a className="app-avatar app-avatar--l" href={href} aria-label={label}>
        {mark}
      </a>
      <div className="app-who__main">
        <a className="app-title app-who__name" href={href}>
          {name}
        </a>
        {sub !== undefined && <div className="app-label app-t2 app-who__sub">{sub}</div>}
        {tags}
      </div>
    </div>
  );
}

export function PanelPart({ title, action }: { title: ReactNode; action?: ReactNode }) {
  return (
    <div className="app-panelpart">
      <h3 className="app-label app-t2">{title}</h3>
      {action}
    </div>
  );
}

export function Meter({ share, label }: { share: number; label: string }) {
  const pct = Math.round(Math.min(1, Math.max(0, share)) * 1000) / 10;
  return (
    <span className="app-meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <span style={{ inlineSize: `${pct}%` }} />
    </span>
  );
}

export function KeyRow({ children }: { children: ReactNode }) {
  return <div className="app-keyrow">{children}</div>;
}
