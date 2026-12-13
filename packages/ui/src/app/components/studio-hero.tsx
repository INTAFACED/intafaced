import type { ReactNode } from 'react';
import { StatusWord } from './status-word.js';

export type StudioArtId = 'security-shield' | 'vault-monolith';

const ART_SRC: Record<StudioArtId, string> = {
  'security-shield': '/art/security-shield.webp',
  'vault-monolith': '/art/vault-monolith.webp',
};

export function StudioHero({
  art,
  title,
  sub,
  status,
  statusTone = 'done',
  actions,
  meta,
  children,
  testId,
}: {
  art?: StudioArtId;
  title: ReactNode;
  sub?: ReactNode;
  status?: ReactNode;
  statusTone?: 'done' | 'waiting' | 'live' | 'plain';
  actions?: ReactNode;
  meta?: ReactNode;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <section className="app-studio" data-testid={testId}>
      {art && (
        <div className="app-studio__stage" aria-hidden="true">
          <img className="app-studio__art" src={ART_SRC[art]} alt="" decoding="async" loading="eager" draggable={false} />
        </div>
      )}
      <div className="app-studio__copy">
        {status !== undefined && <StatusWord tone={statusTone}>{status}</StatusWord>}
        <h1 className="app-title app-studio__title">{title}</h1>
        {sub !== undefined && <p className="app-studio__sub">{sub}</p>}
        {meta !== undefined && <div className="app-studio__meta">{meta}</div>}
      </div>
      {actions !== undefined && <div className="app-studio__actions">{actions}</div>}
      {children}
    </section>
  );
}
