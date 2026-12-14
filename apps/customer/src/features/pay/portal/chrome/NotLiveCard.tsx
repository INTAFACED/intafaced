import type { ReactNode } from 'react';
import { chromeCopy } from './copy';
import './chrome.css';

export type AllowlistCode =
  | 'rail.bank'
  | 'rail.card'
  | 'rail.crypto'
  | 'vendor.kyc'
  | 'vendor.aml'
  | 'vendor.sms'
  | 'vendor.email'
  | 'vendor.tax'
  | 'feed.market'
  | 'chain.go'
  | 'hardware'
  | 'licence'
  | 'owner.decision'
  | 'audit.external';

export function NotLiveCard({
  reason,
  title,
  variant = 'section',
  needs,
  code,
  children,
}: {
  reason: string;
  title?: string;
  variant?: 'page' | 'section';
  needs?: string;
  code?: AllowlistCode;
  children?: ReactNode;
}) {
  chromeCopy.useCopy();
  return (
    <section
      data-testid="pfo-soon"
      className={`pfo-soon${variant === 'page' ? ' pfo-soon--page' : ''}`}
      aria-label={title ?? reason}
      data-needs={needs}
      data-code={code}
    >
      <p className="pfo-soon-reason">{reason}</p>
      {code && (
        <p className="pfo-soon-code">
          <code>{code}</code>
        </p>
      )}
      {title && <h3>{title}</h3>}
      {children && <p>{children}</p>}
    </section>
  );
}
