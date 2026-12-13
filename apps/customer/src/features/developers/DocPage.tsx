import type { ReactNode } from 'react';
import { ReadingTemplate } from '@intafaced/ui/lit/templates';
import { docsCopy } from './developers-docs-copy';

export function DocPage({
  id,
  title,
  lead,
  back,
  children,
}: {
  id: string;
  title: string;
  lead: string;
  back?: string;
  children: ReactNode;
}) {
  const { t } = docsCopy.useCopy();
  return (
    <div data-testid={`developers-${id}`}>
      <ReadingTemplate
        title={title}
        description={lead}
        state={{ kind: 'ready' }}
        body={<div className="lt-stack">{children}</div>}
        footer={<BackLink label={back ?? t('back')} />}
      />
    </div>
  );
}

export function BackLink({ label, href = '/developers' }: { label: string; href?: string }) {
  return (
    <a className="lt-link lt-link-alone" href={href}>
      <span className="lt-arrow lt-arrow-back" aria-hidden="true" /> {label}
    </a>
  );
}

export function GoLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="lt-link lt-link-alone" href={href}>
      {children} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
    </a>
  );
}
