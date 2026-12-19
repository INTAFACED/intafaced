import type { CSSProperties, ReactNode } from 'react';
import { OnlyOn } from '../../product.js';

export type SplitPart = { id: string; name: ReactNode; share: number; figure?: ReactNode; shareText: string };

export function Split({ parts, label }: { parts: readonly SplitPart[]; label: string }) {
  return (
    <div className="app-split" role="group" aria-label={label}>
      <div className="app-split__bar" aria-hidden="true">
        {parts.map((p) => (
          <i key={p.id} style={width(p.share)} />
        ))}
      </div>
      <ul className="app-split__legend">
        {parts.map((p) => (
          <li key={p.id} data-split={p.id} data-group={p.id}>
            <i aria-hidden="true" />
            {p.name}
            {p.figure !== undefined && (
              <OnlyOn on="desktop">
                <b className="app-num app-mask">{p.figure}</b>
              </OnlyOn>
            )}
            <span className="app-num">{p.shareText}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function width(share: number): CSSProperties & { '--app-share': string } {
  return { '--app-share': `${Math.max(0, Math.min(1, share)) * 100}%` };
}
