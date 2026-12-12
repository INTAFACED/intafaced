import type { CSSProperties, ReactNode } from 'react';

export type SplitPart = { id: string; name: ReactNode; share: number; figure?: ReactNode; shareText: string };

export function Split({
  parts,
  label,
  onPress,
  testId,
}: {
  parts: readonly SplitPart[];
  label: string;
  onPress?: () => void;
  testId?: string;
}) {
  const bar = (
    <span className="app-split__bar" aria-hidden="true">
      {parts.map((p) => (
        <i key={p.id} style={width(p.share)} />
      ))}
    </span>
  );
  const items = parts.map((p) => (
    <span key={p.id} className="app-split__item" data-split={p.id} data-group={p.id} role={onPress ? undefined : 'listitem'}>
      <i aria-hidden="true" />
      {p.name}
      {p.figure !== undefined && <b className="app-num app-mask app-only-l">{p.figure}</b>}
      <span className="app-num">{p.shareText}</span>
    </span>
  ));
  if (onPress)
    return (
      <button type="button" className="app-split app-split--press" aria-label={label} onClick={onPress} data-testid={testId}>
        {bar}
        <span className="app-split__legend">{items}</span>
      </button>
    );
  return (
    <div className="app-split" role="group" aria-label={label} data-testid={testId}>
      {bar}
      <span className="app-split__legend" role="list">
        {items}
      </span>
    </div>
  );
}

function width(share: number): CSSProperties & { '--app-share': string } {
  return { '--app-share': `${Math.max(0, Math.min(1, share)) * 100}%` };
}
